import { tailwindCodeGenTextStyles } from "./../../../packages/backend/src/tailwind/tailwindMain";
import {
  flutterMain,
  tailwindMain,
  swiftuiMain,
  htmlMain,
  interactiveHtmlMain,
  composeMain,
  postSettingsChanged,
} from "backend";
import { nodesToJSON } from "backend/src/altNodes/jsonNodeConversion";
import { oldConvertNodesToAltNodes } from "backend/src/altNodes/oldAltConversion";
import { retrieveGenericSolidUIColors } from "backend/src/common/retrieveUI/retrieveColors";
import { collectInteractionDestinationIds } from "backend/src/interactions/interactionModel";
import {
  renderInteractionInitScript,
  withPx2vwRatioScript,
} from "backend/src/interactions/interactionRuntime";
import { flutterCodeGenTextStyles } from "backend/src/flutter/flutterMain";
import { htmlCodeGenTextStyles } from "backend/src/html/htmlMain";
import {
  FONT_CDN_ORIGIN,
  getFontCdnCssUrls,
} from "backend/src/html/fontCdn";
import { swiftUICodeGenTextStyles } from "backend/src/swiftui/swiftuiMain";
import { composeCodeGenTextStyles } from "backend/src/compose/composeMain";
import {
  getExportStats,
  getTotalExportMs,
  resetExportStats,
  setExportProgressListener,
} from "backend/src/common/exportAsyncProxy";
import {
  DownloadHtmlZipMessage,
  DownloadPreviewReadyMessage,
  HtmlZipProgressMessage,
  PreviewDownloadMessage,
  HtmlZipFile,
  PluginSettings,
  SelectionPreviewNode,
  SetRelatedFrameSearchMessage,
  SettingWillChangeMessage,
} from "types";

let userPluginSettings: PluginSettings;
const previewUrlStorageKey = "bitstackPreviewUrl";
// Export checkboxes (interactive, _assets, css/js, px2vw), kept between runs.
const exportOptionsStorageKey = "bitstackExportOptions";
const defaultPreviewUrl = "https://help.gdg168.com/";
const forcedDefaultSettingKeys = new Set<keyof PluginSettings>([
  "framework",
  "htmlGenerationMode",
  "showLayerNames",
  "useColorVariables",
  "embedImages",
  "embedVectors",
]);

export const defaultPluginSettings: PluginSettings = {
  framework: "HTML",
  showLayerNames: true,
  useOldPluginVersion2025: false,
  responsiveRoot: false,
  flutterGenerationMode: "snippet",
  swiftUIGenerationMode: "snippet",
  composeGenerationMode: "snippet",
  roundTailwindValues: true,
  roundTailwindColors: true,
  useColorVariables: true,
  customTailwindPrefix: "",
  embedImages: true,
  embedVectors: true,
  htmlGenerationMode: "html",
  interactiveHtmlExport: false,
  tailwindGenerationMode: "jsx",
  baseFontSize: 16,
  useTailwind4: true,
  thresholdPercent: 15,
  baseFontFamily: "",
  fontFamilyCustomConfig: {},
};

// A helper type guard to ensure the key belongs to the PluginSettings type
function isKeyOfPluginSettings(key: string): key is keyof PluginSettings {
  return key in defaultPluginSettings;
}

const sanitizeFileName = (value: string, fallback: string) => {
  const cleaned = value
    .trim()
    .replace(/[\\/:*?"<>|#%{}^~[\]`;\s]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  return cleaned || fallback;
};

const sanitizeAssetFileName = (value: string, fallback: string) => {
  const cleaned = value
    .normalize("NFKD")
    .replace(/[^\x00-\x7F]/g, "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  return cleaned || fallback;
};

const getDataUrlExtension = (mimeType: string) => {
  switch (mimeType.toLowerCase()) {
    case "image/jpeg":
      return "jpg";
    case "image/svg+xml":
      return "svg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    case "image/png":
    default:
      return "png";
  }
};

const extractDataUrlAssets = (
  content: string,
  filePrefix: string,
  files: HtmlZipFile[],
) => {
  const inlineOnlyDataLayer = "_HELP_CONTENT";
  const dataUrlPattern =
    /data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)/g;
  const tagPattern = /<\/?([a-zA-Z][\w:-]*)([^<>]*)>/g;
  const usedAssetPaths = new Set(files.map((file) => file.path));
  const assetPathByDataUrl = new Map<string, string>();
  const inlineOnlyStack: boolean[] = [];
  const getShortHash = (value: string) => {
    let hash = 0;

    for (let index = 0; index < value.length; index += 1) {
      hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
    }

    return hash.toString(36).padStart(6, "0").slice(0, 8);
  };
  const getDataLayerFromAttributes = (attributes: string) => {
    return (
      attributes.match(/\sdata-layer=(["'])(.*?)\1/i)?.[2]?.trim() || filePrefix
    );
  };
  const createAssetPath = (
    dataLayer: string,
    extension: string,
    base64: string,
  ) => {
    const stableName = sanitizeAssetFileName(dataLayer, filePrefix);
    const hash = getShortHash(base64);
    let assetPath = `_assets/${stableName}-${hash}.${extension}`;
    let duplicateIndex = 2;

    while (usedAssetPaths.has(assetPath)) {
      assetPath = `_assets/${stableName}-${hash}-${duplicateIndex
        .toString()
        .padStart(2, "0")}.${extension}`;
      duplicateIndex += 1;
    }

    usedAssetPaths.add(assetPath);
    return assetPath;
  };

  return content.replace(tagPattern, (tag, tagName, attributes = "") => {
    const normalizedTagName = tagName.toLowerCase();
    const isClosingTag = tag.startsWith("</");
    const isSelfClosingTag =
      tag.endsWith("/>") ||
      [
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
      ].includes(normalizedTagName);

    if (isClosingTag) {
      inlineOnlyStack.pop();
      return tag;
    }

    const isInsideInlineOnlyLayer = inlineOnlyStack.some(Boolean);
    const hasDataImage = attributes.includes("data:image/");
    const dataLayer = getDataLayerFromAttributes(attributes);
    const startsInlineOnlyLayer = dataLayer === inlineOnlyDataLayer;
    const shouldKeepImageInline =
      normalizedTagName === "img" && isInsideInlineOnlyLayer && hasDataImage;

    if (!isSelfClosingTag) {
      inlineOnlyStack.push(isInsideInlineOnlyLayer || startsInlineOnlyLayer);
    }

    if (shouldKeepImageInline || !hasDataImage) {
      return tag;
    }

    const nextAttributes = attributes.replace(
      dataUrlPattern,
      (dataUrl, mimeType, base64) => {
        const existingAssetPath = assetPathByDataUrl.get(dataUrl);
        if (existingAssetPath) {
          return existingAssetPath;
        }

        const extension = getDataUrlExtension(mimeType);
        const assetPath = createAssetPath(dataLayer, extension, base64);

        assetPathByDataUrl.set(dataUrl, assetPath);
        files.push({
          path: assetPath,
          content: base64,
          encoding: "base64",
        });

        return assetPath;
      },
    );

    return `<${tagName}${nextAttributes}>`;
  });
};

type HtmlDocumentAssets = {
  cssHref?: string;
  jsSrc?: string;
  autoInitializeInteractions?: boolean;
  includeSwiperAssets?: boolean;
  includePx2vwRatio?: boolean;
  fontCssUrls?: string[];
};

const swiperCssUrl =
  "https://cdn.jsdelivr.net/npm/swiper@11/swiper-bundle.min.css";
const swiperJsUrl =
  "https://cdn.jsdelivr.net/npm/swiper@11/swiper-bundle.min.js";

const deferImmediateScript = (script: string) => {
  const trimmedScript = script.trim();
  // script.js 只放 runtime 與 figmaHelp 接口，不自動執行：
  // 獨立 html 由 head 的 inline init 啟動，宿主則自行呼叫 figmaHelp.mount(model)
  if (
    /\bfunction\s+initializeFigmaInteractions\s*\(/.test(trimmedScript) &&
    /\nfunction runFigmaInteractionInit\(\) \{/.test(trimmedScript)
  ) {
    return trimmedScript
      .replace(/\n+function runFigmaInteractionInit\(\) \{[\s\S]*$/, "")
      .trim();
  }

  if (
    /\bfunction\s+initializeFigmaInteractions\s*\(/.test(trimmedScript) &&
    /initializeFigmaInteractions\(getFigmaInteractionModel\(\)\);\s*$/.test(
      trimmedScript,
    )
  ) {
    return trimmedScript.replace(
      /\n?initializeFigmaInteractions\(getFigmaInteractionModel\(\)\);\s*$/,
      "",
    );
  }

  if (!/^\(?function\b[\s\S]*\}\)\s*\(\s*\)\s*;?$/.test(trimmedScript)) {
    return trimmedScript;
  }

  return `(function (global) {
  global.initializeFigmaInteractions = function initializeFigmaInteractions() {
${script
  .split("\n")
  .map((line) => `    ${line}`)
  .join("\n")}
  };
})(window);`;
};

const extractInlineScripts = (html: string) => {
  const scripts: string[] = [];
  const htmlWithoutScripts = html.replace(
    /<script(?![^>]*\btype=(["'])application\/json\1)[^>]*>([\s\S]*?)<\/script>/gi,
    (_scriptTag, _quote, scriptContent: string) => {
      const trimmedScript = scriptContent.trim();
      if (trimmedScript) {
        scripts.push(deferImmediateScript(trimmedScript));
      }

      return "";
    },
  );

  return {
    html: htmlWithoutScripts,
    js: scripts.join("\n\n"),
  };
};

const extractDocumentScripts = (html: string) => {
  const jsonScripts: string[] = [];
  const executableScripts: string[] = [];
  const htmlWithoutScripts = html.replace(
    /<script\b([^>]*)>[\s\S]*?<\/script>/gi,
    (scriptTag, attributes: string) => {
      if (/\btype=(["'])application\/json\1/i.test(attributes)) {
        jsonScripts.push(scriptTag);
      } else {
        executableScripts.push(scriptTag);
      }

      return "";
    },
  );

  return {
    html: htmlWithoutScripts.trim(),
    jsonScripts: jsonScripts.join("\n"),
    executableScripts: executableScripts.join("\n"),
  };
};

const convertPxUnitsToPx2vw = (content: string) => {
  const protectedValues: string[] = [];
  const protectedContent = content.replace(
    /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g,
    (dataUrl) => {
      const token = `__FIGMA_TO_CODE_PROTECTED_DATA_URL_${protectedValues.length}__`;
      protectedValues.push(dataUrl);
      return token;
    },
  );

  return protectedContent
    .replace(
      /(^|[^\w-])(-?(?:\d+\.?\d*|\.\d+))px\b/g,
      (_match, prefix: string, pxValue: string) =>
        `${prefix}calc(${pxValue}px * var(--px2vw-ratio, 1))`,
    )
    .replace(
      /__FIGMA_TO_CODE_PROTECTED_DATA_URL_(\d+)__/g,
      (token, index: string) => protectedValues[Number(index)] ?? token,
    );
};

const wrapHtmlDocument = (
  title: string,
  body: string,
  css?: string,
  assets: HtmlDocumentAssets = {},
) => {
  const extractedBody = extractDocumentScripts(body);
  const cssTag = assets.cssHref
    ? `  <link rel="stylesheet" href="${escapeHtmlAttribute(assets.cssHref)}" />\n`
    : css
      ? `  <style>\n${css}\n  </style>\n`
      : "";
  // 字型 CDN：絕對網址，直接點開 html（file://）也載得到
  const fontCssTags = assets.fontCssUrls?.length
    ? `  <link rel="preconnect" href="${FONT_CDN_ORIGIN}" crossorigin />\n${assets.fontCssUrls
        .map(
          (href) =>
            `  <link rel="stylesheet" href="${escapeHtmlAttribute(href)}" />\n`,
        )
        .join("")}`
    : "";
  const swiperCssTag = assets.includeSwiperAssets
    ? `  <link rel="stylesheet" href="${swiperCssUrl}" />\n`
    : "";
  const swiperJsTag = assets.includeSwiperAssets
    ? `  <script src="${swiperJsUrl}" defer></script>\n`
    : "";
  const jsTag = assets.jsSrc
    ? `  <script src="${escapeHtmlAttribute(assets.jsSrc)}" defer></script>\n`
    : "";
  const interactionInitTag =
    assets.jsSrc && assets.autoInitializeInteractions
      ? `  <script>\n${renderInteractionInitScript({
          includePx2vwRatio: assets.includePx2vwRatio,
        })}\n  </script>\n`
      : "";
  const jsonScripts = extractedBody.jsonScripts
    ? `${extractedBody.jsonScripts}\n`
    : "";
  const executableScripts = extractedBody.executableScripts
    ? `${extractedBody.executableScripts}\n`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title.replace(/[<>&"]/g, "")}</title>
${fontCssTags}${swiperCssTag}${cssTag}${jsonScripts}${swiperJsTag}${executableScripts}${jsTag}${interactionInitTag}</head>
<body style="background: #000;">
${extractedBody.html}
</body>
</html>`;
};

const appendHelpControlCSS = (css?: string) => {
  const svgWrapperCSS = `[data-svg-wrapper] > svg {
  display: block;
  width: 100%;
  height: 100%;
}`;

  const helpControlCSS = `[data-layer="_HELP_NAV_PREV"],
[data-layer="_HELP_NAV_NEXT"],
[data-layer="_HELP_PAGINATION"] {
  z-index: 2;
}

[data-layer="_HELP_CLOSE_MODAL"] {
  cursor: pointer;
}`;

  return [
    css,
    css?.includes("[data-svg-wrapper] > svg") ? "" : svgWrapperCSS,
    helpControlCSS,
  ]
    .filter(Boolean)
    .join("\n\n");
};

const formatDownloadTimestamp = () => {
  const date = new Date();
  const pad = (value: number) => value.toString().padStart(2, "0");

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(
    date.getSeconds(),
  )}`;
};

const formatZipTimestamp = () => {
  const date = new Date();
  const pad = (value: number) => value.toString().padStart(2, "0");

  return `${date.getFullYear().toString().slice(-2)}${pad(
    date.getMonth() + 1,
  )}${pad(date.getDate())}${pad(date.getHours())}${pad(
    date.getMinutes(),
  )}${pad(date.getSeconds())}`;
};

const escapeHtmlAttribute = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const getRootStartTagMatch = (html: string) =>
  html.match(/<([a-zA-Z][\w:-]*)(\s[^<>]*)?>/);

const getRootDataLayer = (html: string) => {
  const rootMatch = getRootStartTagMatch(html);
  const attributes = rootMatch?.[2] ?? "";
  const dataLayerMatch = attributes.match(/\sdata-layer=(["'])(.*?)\1/i);

  return dataLayerMatch?.[2]?.trim() || "help";
};

const applyDataLastUpdateToRoot = (html: string) => {
  const timestamp = escapeHtmlAttribute(formatDownloadTimestamp());

  return html.replace(
    /<([a-zA-Z][\w:-]*)(\s[^<>]*)?>/,
    (match, tagName, rawAttributes = "") => {
      const attributes = rawAttributes || "";

      if (/\sdata-last-update=(["']).*?\1/i.test(attributes)) {
        return `<${tagName}${attributes.replace(
          /\sdata-last-update=(["']).*?\1/i,
          ` data-last-update="${timestamp}"`,
        )}>`;
      }

      return `<${tagName}${attributes} data-last-update="${timestamp}">`;
    },
  );
};

const addRobotoToInlineFontFamilies = (html: string) => {
  return html.replace(
    /\sstyle=(["'])(.*?)\1/gi,
    (_styleAttribute, quote: string, styleValue: string) => {
      const nextStyleValue = styleValue.replace(
        /font-family\s*:\s*([^;]+)/gi,
        (fontFamilyDeclaration, fontFamilyValue: string) => {
          if (/roboto/i.test(fontFamilyValue)) {
            return fontFamilyDeclaration;
          }

          return fontFamilyDeclaration.replace(
            fontFamilyValue,
            `${fontFamilyValue.trim()}, Roboto`,
          );
        },
      );

      return ` style=${quote}${nextStyleValue}${quote}`;
    },
  );
};

const prepareHtmlForDownload = (html: string) => {
  return addRobotoToInlineFontFamilies(applyDataLastUpdateToRoot(html));
};

const toPreviewRgb = (color: RGB) => ({
  r: Math.round(color.r * 255),
  g: Math.round(color.g * 255),
  b: Math.round(color.b * 255),
});

const getPreviewFill = (node: SceneNode) => {
  if (!("fills" in node) || !Array.isArray(node.fills)) {
    return null;
  }

  const solidFill = node.fills.find(
    (paint): paint is SolidPaint => paint.type === "SOLID",
  );

  return solidFill ? toPreviewRgb(solidFill.color) : null;
};

const getPreviewSize = (node: SceneNode) => ({
  width: "width" in node ? node.width : null,
  height: "height" in node ? node.height : null,
});

const RELATED_FRAME_NAME_PATTERN = /^(\d+)_([A-Za-z][A-Za-z-]*)$/;

const getRelatedFramePrefix = (node: SceneNode) => {
  return node.name.trim().match(RELATED_FRAME_NAME_PATTERN)?.[1] ?? null;
};

const getRelatedFrameSeedNode = (node: SceneNode) => {
  let current: BaseNode | null = node;

  while (current) {
    if ("type" in current && current.type === "FRAME") {
      const frameNode = current as FrameNode;

      if (getRelatedFramePrefix(frameNode)) {
        return frameNode;
      }
    }

    current = current.parent;
  }

  return getRelatedFramePrefix(node) ? node : null;
};

const buildSelectionPreviewNode = (node: SceneNode): SelectionPreviewNode => {
  const size = getPreviewSize(node);

  return {
    id: node.id,
    name: node.name,
    type: node.type,
    width: size.width,
    height: size.height,
    fill: getPreviewFill(node),
  };
};

const dedupeNodes = (nodes: readonly SceneNode[]) => {
  const seen = new Set<string>();
  const dedupedNodes: SceneNode[] = [];

  for (const node of nodes) {
    if (seen.has(node.id)) {
      continue;
    }

    seen.add(node.id);
    dedupedNodes.push(node);
  }

  return dedupedNodes;
};

// Locale frames of every page, in page order. Scanning all pages is slow in big files
// (a preview page can hold thousands of layers), so the result is kept until a frame is
// created, deleted or renamed, and only page tops, sections and groups are searched,
// which is where the help pages sit (page > Section > 21008_xx).
let localeFrameCache: SceneNode[] | null = null;

const collectLocaleFrames = (
  nodes: readonly SceneNode[],
  found: SceneNode[],
) => {
  for (const node of nodes) {
    if (node.type === "FRAME" && getRelatedFramePrefix(node)) {
      found.push(node);
    } else if (node.type === "SECTION" || node.type === "GROUP") {
      collectLocaleFrames(node.children, found);
    }
  }
};

const getAllLocaleFrames = async () => {
  if (!localeFrameCache) {
    await figma.loadAllPagesAsync();
    const found: SceneNode[] = [];
    for (const page of figma.root.children) {
      collectLocaleFrames(page.children, found);
    }
    localeFrameCache = found;
  }
  return localeFrameCache.filter((node) => !node.removed);
};

const affectsLocaleFrames = (event: DocumentChangeEvent) =>
  event.documentChanges.some(
    (change) =>
      change.type === "CREATE" ||
      change.type === "DELETE" ||
      (change.type === "PROPERTY_CHANGE" && change.properties.includes("name")),
  );

// Each language usually sits on its own page (cn, cm, en, …), so every page is searched.
const findRelatedLocaleFrames = async (selectedNodes: readonly SceneNode[]) => {
  const seedNodes = selectedNodes
    .map((node) => getRelatedFrameSeedNode(node))
    .filter((node): node is SceneNode => Boolean(node));
  const prefixes = new Set(
    seedNodes
      .map((node) => getRelatedFramePrefix(node))
      .filter((prefix): prefix is string => Boolean(prefix)),
  );
  const localeFrames = await getAllLocaleFrames();

  if (prefixes.size === 0) {
    return localeFrames;
  }

  const relatedFrames = localeFrames.filter((node) => {
    const prefix = getRelatedFramePrefix(node);
    return Boolean(prefix && prefixes.has(prefix));
  });

  return dedupeNodes([...relatedFrames, ...seedNodes]);
};

const buildSelectionPreviewNodes = async (
  includeRelatedFrames = false,
  sourceNodes: readonly SceneNode[] = figma.currentPage.selection,
): Promise<SelectionPreviewNode[]> => {
  const previewNodes = includeRelatedFrames
    ? await findRelatedLocaleFrames(sourceNodes)
    : sourceNodes;

  return previewNodes.map(buildSelectionPreviewNode);
};

const postSelectionPreviewData = async (
  includeRelatedFrames = false,
  sourceNodes?: readonly SceneNode[],
) => {
  figma.ui.postMessage({
    type: "selection-preview-data",
    nodes: await buildSelectionPreviewNodes(includeRelatedFrames, sourceNodes),
  });
};

const postPreviewUrlSetting = async () => {
  const storedPreviewUrl =
    (await figma.clientStorage.getAsync(previewUrlStorageKey)) ||
    figma.root.getPluginData(previewUrlStorageKey);
  const previewUrl =
    typeof storedPreviewUrl === "string" &&
    /^https?:\/\//.test(storedPreviewUrl)
      ? storedPreviewUrl
      : defaultPreviewUrl;

  console.log("[preview-url] loaded", {
    clientStorage: await figma.clientStorage.getAsync(previewUrlStorageKey),
    rootPluginData: figma.root.getPluginData(previewUrlStorageKey),
    previewUrl,
  });

  figma.ui.postMessage({
    type: "preview-url-setting",
    previewUrl,
  });
};

const normalizePreviewUrl = (value: string) => {
  const trimmed = value.trim();

  if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) {
    throw new Error("Preview URL must start with http:// or https://.");
  }

  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
};

type HtmlExportSection = {
  name: string;
  folder: string;
  fileName: string;
  html: string;
  css?: string;
  js?: string;
  usesSwiper: boolean;
  fontCssUrls: string[];
  assets: HtmlZipFile[];
};

const getSceneNodeById = async (nodeId: string) => {
  const node = await figma.getNodeByIdAsync(nodeId);

  if (!node || !("type" in node) || !("visible" in node)) {
    throw new Error("Selected frame was not found.");
  }

  return node as SceneNode;
};

const getSceneNodesByIds = async (nodeIds: readonly string[]) => {
  const seen = new Set<string>();
  const nodes: SceneNode[] = [];

  for (const nodeId of nodeIds) {
    if (seen.has(nodeId)) {
      continue;
    }

    seen.add(nodeId);
    nodes.push(await getSceneNodeById(nodeId));
  }

  return nodes;
};

const postHtmlZipProgress = (current: number, total: number, label: string) => {
  figma.ui.postMessage({
    type: "html-zip-progress",
    current,
    total,
    label,
  } as HtmlZipProgressMessage);
};

const getUniqueFolderName = (
  baseName: string,
  usedFolderNames: Map<string, number>,
) => {
  const usedCount = usedFolderNames.get(baseName) ?? 0;
  usedFolderNames.set(baseName, usedCount + 1);

  return usedCount === 0
    ? baseName
    : `${baseName}-${(usedCount + 1).toString().padStart(2, "0")}`;
};

const getNumericNamePrefixes = (nodes: readonly SceneNode[]) => {
  const prefixes: string[] = [];
  const seen = new Set<string>();

  for (const node of nodes) {
    const prefix = node.name.match(/^(\d+)(?=[-_]|$)/)?.[1] ?? "";
    if (prefix && !seen.has(prefix)) {
      seen.add(prefix);
      prefixes.push(prefix);
    }
  }

  return prefixes;
};

const getZipFileName = (
  selectedNodes: readonly SceneNode[],
  sections: HtmlExportSection[],
) => {
  if (selectedNodes.length === 1) {
    return `${sections[0]?.fileName.replace(/\.html$/i, "") || "help"}.zip`;
  }

  const numericPrefixes = getNumericNamePrefixes(selectedNodes);
  const baseName =
    numericPrefixes.length > 0
      ? sanitizeFileName(numericPrefixes.join("_"), "figma-sections")
      : "figma-sections";

  return `${baseName}-${formatZipTimestamp()}.zip`;
};

const getUniqueFileName = (fileName: string, usedFileNames: Set<string>) => {
  if (!usedFileNames.has(fileName)) {
    usedFileNames.add(fileName);
    return fileName;
  }

  const extensionMatch = fileName.match(/(\.[^.]+)$/);
  const extension = extensionMatch?.[1] ?? "";
  const baseName = extension ? fileName.slice(0, -extension.length) : fileName;
  let duplicateIndex = 2;
  let nextFileName = `${baseName}-${duplicateIndex
    .toString()
    .padStart(2, "0")}${extension}`;

  while (usedFileNames.has(nextFileName)) {
    duplicateIndex += 1;
    nextFileName = `${baseName}-${duplicateIndex
      .toString()
      .padStart(2, "0")}${extension}`;
  }

  usedFileNames.add(nextFileName);
  return nextFileName;
};

const collectNodeIds = (nodes: readonly SceneNode[]) => {
  const ids = new Set<string>();
  const visit = (node: any) => {
    if (!node?.id) {
      return;
    }

    ids.add(node.id);

    if (Array.isArray(node.children)) {
      node.children.forEach(visit);
    }
  };

  nodes.forEach(visit);
  return ids;
};

const getInteractionTemplateNodes = async (
  convertedSelection: SceneNode[],
  settings: PluginSettings,
) => {
  const exportedIds = collectNodeIds(convertedSelection);
  const queuedDestinationIds =
    collectInteractionDestinationIds(convertedSelection);
  const processedDestinationIds = new Set<string>();
  const templateNodes: SceneNode[] = [];

  while (queuedDestinationIds.length > 0) {
    const destinationId = queuedDestinationIds.shift();
    if (
      !destinationId ||
      exportedIds.has(destinationId) ||
      processedDestinationIds.has(destinationId)
    ) {
      continue;
    }
    processedDestinationIds.add(destinationId);

    const destination = await figma.getNodeByIdAsync(destinationId);
    if (
      !destination ||
      !("type" in destination) ||
      !("visible" in destination)
    ) {
      continue;
    }

    const convertedDestination = settings.useOldPluginVersion2025
      ? oldConvertNodesToAltNodes([destination as SceneNode], null)
      : await nodesToJSON([destination as SceneNode], settings);
    const convertedTemplateNodes = convertedDestination as SceneNode[];

    templateNodes.push(...convertedTemplateNodes);
    collectNodeIds(convertedTemplateNodes).forEach((id) => exportedIds.add(id));
    collectInteractionDestinationIds(convertedTemplateNodes).forEach(
      (nestedDestinationId) => {
        if (
          !exportedIds.has(nestedDestinationId) &&
          !processedDestinationIds.has(nestedDestinationId)
        ) {
          queuedDestinationIds.push(nestedDestinationId);
        }
      },
    );
  }

  return templateNodes;
};

// Where the time of the last export went, shown in the plugin so slow steps can be found.
// Stage times exclude the image/vector exports that happen inside them, which are listed
// on their own.
type ExportTiming = {
  totalMs: number;
  frames: number;
  structureMs: number;
  htmlMs: number;
  postMs: number;
  images: { count: number; ms: number };
  vectors: { count: number; ms: number };
};
let lastExportTiming: ExportTiming | null = null;
let lastExportWasCached = false;

const buildHtmlExportSections = async (
  settings: PluginSettings,
  extractImages: boolean,
  interactiveHtmlExport: boolean,
  extractCodeAssets: boolean,
  usePx2vw: boolean,
  nodes?: readonly SceneNode[],
) => {
  const selectedNodes = nodes ?? figma.currentPage.selection;

  if (selectedNodes.length === 0) {
    throw new Error("Please select at least one section or frame.");
  }

  const exportSettings: PluginSettings = {
    ...settings,
    framework: "HTML",
    htmlGenerationMode: "html",
    interactiveHtmlExport,
    embedImages: true,
  };

  const sections: HtmlExportSection[] = [];
  const multiExport = selectedNodes.length > 1;
  const usedFolderNames = new Map<string, number>();
  const runStart = Date.now();
  const timing: ExportTiming = {
    totalMs: 0,
    frames: selectedNodes.length,
    structureMs: 0,
    htmlMs: 0,
    postMs: 0,
    images: { count: 0, ms: 0 },
    vectors: { count: 0, ms: 0 },
  };
  resetExportStats();
  // Time since `start`, minus the exports that ran in between.
  const stageMs = (start: number, exportMsAtStart: number) =>
    Date.now() - start - (getTotalExportMs() - exportMsAtStart);

  for (const [index, node] of selectedNodes.entries()) {
    const sectionLabel = node.name || `section ${index + 1}`;
    postHtmlZipProgress(index, selectedNodes.length, `正在處理 ${sectionLabel}…`);
    // A frame can take a while; show the running count of exported layers and images.
    setExportProgressListener((count) => {
      if (count % 5 === 0) {
        postHtmlZipProgress(
          index,
          selectedNodes.length,
          `正在處理 ${sectionLabel}…（已匯出 ${count} 個圖層／圖片）`,
        );
      }
    });
    const baseName = sanitizeFileName(
      node.name,
      `section-${(index + 1).toString().padStart(2, "0")}`,
    );
    const folder = multiExport
      ? getUniqueFolderName(baseName, usedFolderNames)
      : baseName;
    let stageStart = Date.now();
    let exportMsAtStart = getTotalExportMs();
    const convertedSelection = settings.useOldPluginVersion2025
      ? oldConvertNodesToAltNodes([node], null)
      : await nodesToJSON([node], exportSettings);
    const convertedSceneNodes = convertedSelection as SceneNode[];
    const templateNodes = interactiveHtmlExport
      ? await getInteractionTemplateNodes(convertedSceneNodes, exportSettings)
      : [];
    timing.structureMs += stageMs(stageStart, exportMsAtStart);
    stageStart = Date.now();
    exportMsAtStart = getTotalExportMs();
    const result = interactiveHtmlExport
      ? await interactiveHtmlMain(
          convertedSceneNodes,
          exportSettings,
          false,
          templateNodes,
        )
      : await htmlMain(convertedSceneNodes, exportSettings);
    timing.htmlMs += stageMs(stageStart, exportMsAtStart);
    stageStart = Date.now();
    const assets: HtmlZipFile[] = [];
    const htmlWithAssets = extractImages
      ? extractDataUrlAssets(result.html, "image", assets)
      : result.html;
    let css = appendHelpControlCSS(result.css);
    if (css && extractImages) {
      css = extractDataUrlAssets(css, "css-image", assets);
    }
    const preparedHtml = prepareHtmlForDownload(htmlWithAssets);
    const extractedScripts = extractCodeAssets
      ? extractInlineScripts(preparedHtml)
      : null;
    const html = extractedScripts?.html ?? preparedHtml;
    const dataLayer = getRootDataLayer(html);
    const fileName = `${sanitizeFileName(dataLayer, "help")}.html`;

    sections.push({
      name: baseName,
      folder,
      fileName,
      html: usePx2vw ? convertPxUnitsToPx2vw(html) : html,
      css: usePx2vw && css ? convertPxUnitsToPx2vw(css) : css,
      js:
        usePx2vw && extractedScripts?.js
          ? withPx2vwRatioScript(convertPxUnitsToPx2vw(extractedScripts.js))
          : extractedScripts?.js,
      usesSwiper: html.includes("data-fig-carousel-root"),
      // 語系取自 frame 名稱（21008_cn → cn）
      fontCssUrls: getFontCdnCssUrls(
        node.name.trim().match(RELATED_FRAME_NAME_PATTERN)?.[2],
        html,
        css,
      ),
      assets,
    });
    timing.postMs += Date.now() - stageStart;
    setExportProgressListener(null);
    postHtmlZipProgress(
      index + 1,
      selectedNodes.length,
      `完成 ${sectionLabel}`,
    );
  }

  const stats = getExportStats();
  for (const format of Object.keys(stats)) {
    const bucket = /SVG/.test(format)
      ? timing.vectors
      : /PNG|JPG/.test(format)
        ? timing.images
        : null;
    if (bucket) {
      bucket.count += stats[format].count;
      bucket.ms += stats[format].ms;
    }
  }
  timing.totalMs = Date.now() - runStart;
  lastExportTiming = timing;
  console.log("[timing] export", timing);

  return sections;
};

// Exports are kept until the document or settings change. Building the interactive html
// (every variant and image) is the slow part, so previewing a frame and then downloading
// it, or previewing it again, only builds it once.
const exportCache = new Map<
  string,
  Promise<Awaited<ReturnType<typeof buildHtmlDownloadUncached>>>
>();

const buildHtmlDownload = (
  ...args: Parameters<typeof buildHtmlDownloadUncached>
) => {
  const [, ...options] = args;
  const target = args[6];
  // Without explicit ids the export uses the current selection, which is then part of the key.
  const selectionIds =
    target?.nodeId || target?.nodeIds?.length
      ? null
      : figma.currentPage.selection.map((node) => node.id);
  const key = JSON.stringify([options, selectionIds]);
  let pending = exportCache.get(key);
  lastExportWasCached = Boolean(pending);
  if (!pending) {
    pending = buildHtmlDownloadUncached(...args);
    exportCache.set(key, pending);
    // A failed export is not kept, so trying again builds it again.
    pending.catch(() => exportCache.delete(key));
  }
  return pending;
};

const buildHtmlDownloadUncached = async (
  settings: PluginSettings,
  extractImages: boolean,
  interactiveHtmlExport: boolean = false,
  extractCodeAssets: boolean = false,
  autoInitializeInteractions: boolean = true,
  usePx2vw: boolean = false,
  options: { nodeId?: string; nodeIds?: readonly string[] } = {},
) => {
  const selectedNodes = options.nodeId
    ? [await getSceneNodeById(options.nodeId)]
    : options.nodeIds?.length
      ? await getSceneNodesByIds(options.nodeIds)
      : figma.currentPage.selection;
  postHtmlZipProgress(0, selectedNodes.length, "Starting export...");
  const sections = await buildHtmlExportSections(
    settings,
    extractImages,
    interactiveHtmlExport,
    extractCodeAssets,
    usePx2vw,
    selectedNodes,
  );
  const timing = lastExportTiming;

  if (!extractImages && !extractCodeAssets && sections.length === 1) {
    const section = sections[0];

    return {
      timing,
      type: "html-file-ready" as const,
      fileName: section.fileName,
      content: wrapHtmlDocument(section.name, section.html, section.css, {
        includeSwiperAssets: section.usesSwiper,
        fontCssUrls: section.fontCssUrls,
      }),
    };
  }

  const files: HtmlZipFile[] = [];
  const usedFileNames = new Set<string>();

  for (const section of sections) {
    const htmlFileName =
      extractImages || extractCodeAssets
        ? section.fileName
        : getUniqueFileName(section.fileName, usedFileNames);
    const cssFileName = "styles.css";
    const jsFileName = "script.js";
    const isFolderExport =
      sections.length > 1 && (extractImages || extractCodeAssets);
    const htmlPath = isFolderExport
      ? `${section.folder}/${htmlFileName}`
      : htmlFileName;
    const cssPath = isFolderExport
      ? `${section.folder}/${cssFileName}`
      : cssFileName;
    const jsPath = isFolderExport
      ? `${section.folder}/${jsFileName}`
      : jsFileName;
    const cssHref =
      extractCodeAssets && section.css ? `./${cssFileName}` : undefined;
    const jsSrc =
      extractCodeAssets && section.js ? `./${jsFileName}` : undefined;

    files.push({
      path: htmlPath,
      content: wrapHtmlDocument(
        section.name,
        section.html,
        extractCodeAssets ? undefined : section.css,
        {
          cssHref,
          jsSrc,
          autoInitializeInteractions,
          includeSwiperAssets: section.usesSwiper,
          includePx2vwRatio: usePx2vw && Boolean(section.js),
          fontCssUrls: section.fontCssUrls,
        },
      ),
      encoding: "text",
    });

    if (extractCodeAssets && section.css) {
      files.push({
        path: cssPath,
        content: section.css,
        encoding: "text",
      });
    }

    if (extractCodeAssets && section.js) {
      files.push({
        path: jsPath,
        content: section.js,
        encoding: "text",
      });
    }

    if (extractImages) {
      files.push(
        ...section.assets.map((asset) => ({
          ...asset,
          path:
            sections.length === 1
              ? asset.path
              : `${section.folder}/${asset.path}`,
        })),
      );
    }
  }

  return {
    timing,
    type: "html-zip-ready" as const,
    fileName: getZipFileName(selectedNodes, sections),
    files,
  };
};

const getUserSettings = async () => {
  console.log("[DEBUG] getUserSettings - Starting to fetch user settings");
  const possiblePluginSrcSettings =
    (await figma.clientStorage.getAsync("userPluginSettings")) ?? {};
  console.log(
    "[DEBUG] getUserSettings - Raw settings from storage:",
    possiblePluginSrcSettings,
  );

  const updatedPluginSrcSettings = {
    ...defaultPluginSettings,
    ...Object.keys(defaultPluginSettings).reduce((validSettings, key) => {
      if (
        isKeyOfPluginSettings(key) &&
        key in possiblePluginSrcSettings &&
        typeof possiblePluginSrcSettings[key] ===
          typeof defaultPluginSettings[key] &&
        !forcedDefaultSettingKeys.has(key)
      ) {
        validSettings[key] = possiblePluginSrcSettings[key] as any;
      }
      return validSettings;
    }, {} as Partial<PluginSettings>),
  };

  userPluginSettings = updatedPluginSrcSettings as PluginSettings;
  console.log("[DEBUG] getUserSettings - Final settings:", userPluginSettings);
  return userPluginSettings;
};

const initSettings = async () => {
  console.log("[DEBUG] initSettings - Initializing plugin settings");
  await getUserSettings();
  postSettingsChanged(userPluginSettings);
};

const buildHtmlPreviewForNode = async (
  nodeId: string,
  settings: PluginSettings,
) => {
  const node = await figma.getNodeByIdAsync(nodeId);

  if (!node || !("type" in node)) {
    throw new Error("Selected frame was not found.");
  }

  const sceneNode = node as SceneNode;
  const exportSettings: PluginSettings = {
    ...settings,
    framework: "HTML",
    htmlGenerationMode: "html",
    embedImages: true,
  };
  const convertedSelection = settings.useOldPluginVersion2025
    ? oldConvertNodesToAltNodes([sceneNode], null)
    : await nodesToJSON([sceneNode], exportSettings);
  const result = await htmlMain(
    convertedSelection as SceneNode[],
    exportSettings,
  );

  return {
    nodeId: sceneNode.id,
    name: sceneNode.name,
    html: result.html,
    css: result.css,
  };
};

// ---- Font check ---------------------------------------------------------------------

type FontUsage = {
  family: string;
  style: string;
  chars: number;
  // Language frames using it, with how many characters each.
  frames: { name: string; chars: number }[];
  layerIds: string[];
  sample: string;
  missing: boolean;
};

// Text layers of a frame, including the other variants of every component set used in it
// (the other tabs and pages of a help page live there, not in the frame itself).
const getFrameTextNodes = async (frame: SceneNode) => {
  const texts = new Map<string, TextNode>();
  if (!("findAllWithCriteria" in frame)) {
    return [];
  }
  const container = frame as FrameNode;
  for (const text of container.findAllWithCriteria({ types: ["TEXT"] })) {
    texts.set(text.id, text);
  }
  const variantSets = new Set<string>();
  for (const instance of container.findAllWithCriteria({ types: ["INSTANCE"] })) {
    const main = await instance.getMainComponentAsync();
    const set = main?.parent;
    if (set && set.type === "COMPONENT_SET" && !variantSets.has(set.id)) {
      variantSets.add(set.id);
      for (const text of set.findAllWithCriteria({ types: ["TEXT"] })) {
        texts.set(text.id, text);
      }
    }
  }
  return [...texts.values()];
};

const collectFontUsage = async (nodeIds: readonly string[]) => {
  const usage = new Map<string, FontUsage>();
  // Awaited into variables first: Figma's plugin engine (QuickJS) cannot compile
  // `for (… of await …)` once it is built down to generators, and the whole plugin
  // then fails to load with "stack underflow".
  const frames = await getSceneNodesByIds(nodeIds);
  for (const frame of frames) {
    const charsInFrame = new Map<string, number>();
    const texts = await getFrameTextNodes(frame);
    for (const text of texts) {
      for (const segment of text.getStyledTextSegments(["fontName"])) {
        const font = segment.fontName;
        const key = `${font.family}|${font.style}`;
        const characters = segment.characters.replace(/\s+/g, "");
        if (!characters) {
          continue;
        }
        let entry = usage.get(key);
        if (!entry) {
          entry = {
            family: font.family,
            style: font.style,
            chars: 0,
            frames: [],
            layerIds: [],
            sample: "",
            missing: false,
          };
          usage.set(key, entry);
        }
        entry.chars += characters.length;
        entry.missing = entry.missing || text.hasMissingFont;
        if (!entry.layerIds.includes(text.id)) {
          entry.layerIds.push(text.id);
        }
        if (entry.sample.length < 24) {
          entry.sample = (entry.sample + characters).slice(0, 24);
        }
        charsInFrame.set(key, (charsInFrame.get(key) ?? 0) + characters.length);
      }
    }
    charsInFrame.forEach((chars, key) =>
      usage.get(key)?.frames.push({ name: frame.name, chars }),
    );
  }
  return [...usage.values()].sort((a, b) => b.chars - a.chars);
};

// Programmatic selection (from the font check) must not reshuffle the frame list.
let ignoreSelectionChangeUntil = 0;

const selectLayers = async (layerIds: readonly string[]) => {
  const layers: SceneNode[] = [];
  for (const id of layerIds) {
    const node = await figma.getNodeByIdAsync(id);
    if (node && "visible" in node) {
      layers.push(node as SceneNode);
    }
  }
  if (layers.length === 0) {
    return;
  }
  // Select on the page of the first layer; layers on other pages cannot be selected with it.
  let page: BaseNode | null = layers[0];
  while (page && page.type !== "PAGE") {
    page = page.parent;
  }
  if (!page) {
    return;
  }
  const onPage = layers.filter((layer) => {
    let current: BaseNode | null = layer;
    while (current && current.type !== "PAGE") {
      current = current.parent;
    }
    return current?.id === page!.id;
  });
  ignoreSelectionChangeUntil = Date.now() + 1500;
  await figma.setCurrentPageAsync(page as PageNode);
  figma.currentPage.selection = onPage;
  figma.viewport.scrollAndZoomIntoView(onPage);
};

const standardMode = async () => {
  console.log("[DEBUG] standardMode - Starting standard mode initialization");
  figma.showUI(__html__, { width: 450, height: 700, themeColors: true });
  let initialized = false;
  let includeRelatedFrames = false;
  const initializeOnce = async () => {
    if (initialized) {
      return;
    }
    initialized = true;
    postSelectionPreviewData(includeRelatedFrames);
    await initSettings();
  };

  // Clicks and edits come in bursts (dragging fires dozens of changes), so the list is
  // refreshed once things settle instead of on every event.
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleSelectionRefresh = (delay: number) => {
    if (refreshTimer) {
      clearTimeout(refreshTimer);
    }
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      postSelectionPreviewData(includeRelatedFrames);
    }, delay);
  };

  figma.on("selectionchange", () => {
    if (Date.now() < ignoreSelectionChangeUntil) {
      return;
    }
    scheduleSelectionRefresh(120);
  });

  figma.loadAllPagesAsync();
  figma.on("documentchange", (event) => {
    exportCache.clear();
    if (affectsLocaleFrames(event)) {
      localeFrameCache = null;
    }
    scheduleSelectionRefresh(400);
  });

  figma.ui.onmessage = async (msg) => {
    console.log(
      "[DEBUG] figma.ui.onmessage",
      msg?.type ? `type=${msg.type}` : "unknown type",
    );

    if (msg.type === "ui-ready") {
      await initializeOnce();
      await postPreviewUrlSetting();
      const exportOptions = await figma.clientStorage.getAsync(
        exportOptionsStorageKey,
      );
      if (exportOptions && typeof exportOptions === "object") {
        figma.ui.postMessage({ type: "export-options", options: exportOptions });
      }
    } else if (msg.type === "save-export-options") {
      await figma.clientStorage.setAsync(
        exportOptionsStorageKey,
        (msg as { options: unknown }).options,
      );
    } else if (msg.type === "pluginSettingWillChange") {
      const { key, value } = msg as SettingWillChangeMessage<unknown>;
      console.log(`[DEBUG] Setting changed: ${key} = ${value}`);
      (userPluginSettings as any)[key] = value;
      exportCache.clear();
      figma.clientStorage.setAsync("userPluginSettings", userPluginSettings);
    } else if (msg.type === "download-html-zip") {
      try {
        const {
          extractImages,
          interactiveHtmlExport,
          extractCodeAssets,
          autoInitializeInteractions,
          usePx2vw,
          nodeId,
          nodeIds,
        } = msg as DownloadHtmlZipMessage;
        const downloadData = await buildHtmlDownload(
          userPluginSettings,
          extractImages,
          Boolean(interactiveHtmlExport),
          Boolean(extractCodeAssets),
          autoInitializeInteractions !== false,
          Boolean(usePx2vw),
          { nodeId, nodeIds },
        );
        figma.ui.postMessage(downloadData);
        figma.ui.postMessage({
          type: "export-timing",
          purpose: "download",
          cached: lastExportWasCached,
          timing: downloadData.timing,
        });
      } catch (error) {
        figma.ui.postMessage({
          type: "html-zip-error",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } else if (msg.type === "preview-download") {
      // Built by the same buildHtmlDownload as the Download button, so the preview is
      // exactly the html in the zip.
      try {
        const {
          nodeId,
          extractImages,
          interactiveHtmlExport,
          extractCodeAssets,
          autoInitializeInteractions,
          usePx2vw,
        } = msg as PreviewDownloadMessage;
        const downloadData = await buildHtmlDownload(
          userPluginSettings,
          extractImages,
          Boolean(interactiveHtmlExport),
          Boolean(extractCodeAssets),
          autoInitializeInteractions !== false,
          Boolean(usePx2vw),
          { nodeId },
        );
        figma.ui.postMessage({
          type: "download-preview-ready",
          nodeId,
          fileName: downloadData.fileName,
          files:
            downloadData.type === "html-zip-ready"
              ? downloadData.files
              : [
                  {
                    path: downloadData.fileName,
                    content: downloadData.content,
                    encoding: "text",
                  },
                ],
        } as DownloadPreviewReadyMessage);
        figma.ui.postMessage({
          type: "export-timing",
          purpose: "preview",
          cached: lastExportWasCached,
          timing: downloadData.timing,
        });
      } catch (error) {
        figma.ui.postMessage({
          type: "download-preview-error",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } else if (msg.type === "check-fonts") {
      try {
        const { nodeIds } = msg as { nodeIds: string[] };
        figma.ui.postMessage({
          type: "font-report",
          fonts: await collectFontUsage(nodeIds),
          frameCount: nodeIds.length,
        });
      } catch (error) {
        figma.ui.postMessage({
          type: "font-report-error",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } else if (msg.type === "select-layers") {
      await selectLayers((msg as { layerIds: string[] }).layerIds);
    } else if (msg.type === "preview-grid") {
      // One "preview download" per frame, sent as each is ready so the grid fills in.
      const {
        nodeIds,
        extractImages,
        interactiveHtmlExport,
        extractCodeAssets,
        autoInitializeInteractions,
        usePx2vw,
      } = msg as Omit<PreviewDownloadMessage, "type" | "nodeId"> & {
        nodeIds: string[];
      };
      for (const nodeId of nodeIds) {
        try {
          const downloadData = await buildHtmlDownload(
            userPluginSettings,
            extractImages,
            Boolean(interactiveHtmlExport),
            Boolean(extractCodeAssets),
            autoInitializeInteractions !== false,
            Boolean(usePx2vw),
            { nodeId },
          );
          figma.ui.postMessage({
            type: "grid-preview-item",
            nodeId,
            files:
              downloadData.type === "html-zip-ready"
                ? downloadData.files
                : [
                    {
                      path: downloadData.fileName,
                      content: downloadData.content,
                      encoding: "text",
                    },
                  ],
          });
        } catch (error) {
          figma.ui.postMessage({
            type: "grid-preview-item",
            nodeId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      figma.ui.postMessage({ type: "grid-preview-done" });
    } else if (msg.type === "set-related-frame-search") {
      const { enabled, nodeIds } = msg as SetRelatedFrameSearchMessage;
      includeRelatedFrames = enabled;
      localeFrameCache = null;
      const sourceNodes =
        enabled && nodeIds?.length
          ? await getSceneNodesByIds(nodeIds)
          : undefined;

      postSelectionPreviewData(includeRelatedFrames, sourceNodes);
    } else if (msg.type === "resize-ui") {
      const { width, height } = msg as {
        type: "resize-ui";
        width: number;
        height: number;
      };
      figma.ui.resize(width, height);
    } else if (msg.type === "save-preview-url") {
      const { previewUrl } = msg as {
        type: "save-preview-url";
        previewUrl: string;
      };
      const normalizedPreviewUrl = normalizePreviewUrl(previewUrl);

      await figma.clientStorage.setAsync(
        previewUrlStorageKey,
        normalizedPreviewUrl,
      );
      figma.root.setPluginData(previewUrlStorageKey, normalizedPreviewUrl);
      console.log("[preview-url] saved", {
        clientStorage: await figma.clientStorage.getAsync(previewUrlStorageKey),
        rootPluginData: figma.root.getPluginData(previewUrlStorageKey),
        previewUrl: normalizedPreviewUrl,
      });
      figma.ui.postMessage({
        type: "preview-url-setting",
        previewUrl: normalizedPreviewUrl,
      });
    } else if (msg.type === "preview-node") {
      try {
        const { nodeId } = msg as { type: "preview-node"; nodeId: string };
        const preview = await buildHtmlPreviewForNode(
          nodeId,
          userPluginSettings,
        );

        figma.ui.postMessage({
          type: "preview-node-ready",
          ...preview,
        });
      } catch (error) {
        figma.ui.postMessage({
          type: "preview-node-error",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } else if (msg.type === "get-selection-json") {
      console.log("[DEBUG] get-selection-json message received");

      const nodes = figma.currentPage.selection;
      if (nodes.length === 0) {
        figma.ui.postMessage({
          type: "selection-json",
          data: { message: "No nodes selected" },
        });
        return;
      }
      const result: {
        json?: SceneNode[];
        oldConversion?: any;
        newConversion?: any;
      } = {};

      try {
        result.json = (await Promise.all(
          nodes.map(
            async (node) =>
              (
                (await node.exportAsync({
                  format: "JSON_REST_V1",
                })) as any
              ).document,
          ),
        )) as SceneNode[];
      } catch (error) {
        console.error("Error exporting JSON:", error);
      }

      try {
        const newNodes = await nodesToJSON(nodes, userPluginSettings);
        const removeParent = (node: any) => {
          if (node.parent) {
            delete node.parent;
          }
          if (node.children) {
            node.children.forEach(removeParent);
          }
        };
        newNodes.forEach(removeParent);
        result.newConversion = newNodes;
      } catch (error) {
        console.error("Error in new conversion:", error);
      }

      const nodeJson = result;

      console.log(
        "[DEBUG] Exported node JSON:",
        `jsonCount=${result.json?.length ?? 0}`,
        `newConversionCount=${result.newConversion?.length ?? 0}`,
      );

      // Send the JSON data back to the UI
      figma.ui.postMessage({
        type: "selection-json",
        data: nodeJson,
      });
    }
  };
};

const codegenMode = async () => {
  console.log("[DEBUG] codegenMode - Starting codegen mode initialization");
  // figma.showUI(__html__, { visible: false });
  await getUserSettings();

  figma.codegen.on(
    "generate",
    async ({ language, node }: CodegenEvent): Promise<CodegenResult[]> => {
      console.log(
        `[DEBUG] codegen.generate - Language: ${language}, Node: id=${node.id}, type=${node.type}`,
      );

      const convertedSelection = await nodesToJSON([node], userPluginSettings);
      console.log(
        "[DEBUG] codegen.generate - Converted selection count:",
        convertedSelection.length,
      );

      switch (language) {
        case "html":
          return [
            {
              title: "Code",
              code: (
                await htmlMain(
                  convertedSelection,
                  { ...userPluginSettings, htmlGenerationMode: "html" },
                  true,
                )
              ).html,
              language: "HTML",
            },
            {
              title: "Text Styles",
              code: htmlCodeGenTextStyles(userPluginSettings),
              language: "HTML",
            },
          ];
        case "html_jsx":
          return [
            {
              title: "Code",
              code: (
                await htmlMain(
                  convertedSelection,
                  { ...userPluginSettings, htmlGenerationMode: "jsx" },
                  true,
                )
              ).html,
              language: "HTML",
            },
            {
              title: "Text Styles",
              code: htmlCodeGenTextStyles(userPluginSettings),
              language: "HTML",
            },
          ];

        case "html_svelte":
          return [
            {
              title: "Code",
              code: (
                await htmlMain(
                  convertedSelection,
                  { ...userPluginSettings, htmlGenerationMode: "svelte" },
                  true,
                )
              ).html,
              language: "HTML",
            },
            {
              title: "Text Styles",
              code: htmlCodeGenTextStyles(userPluginSettings),
              language: "HTML",
            },
          ];

        case "html_styled_components":
          return [
            {
              title: "Code",
              code: (
                await htmlMain(
                  convertedSelection,
                  {
                    ...userPluginSettings,
                    htmlGenerationMode: "styled-components",
                  },
                  true,
                )
              ).html,
              language: "HTML",
            },
            {
              title: "Text Styles",
              code: htmlCodeGenTextStyles(userPluginSettings),
              language: "HTML",
            },
          ];

        case "tailwind":
        case "tailwind_jsx":
          return [
            {
              title: "Code",
              code: await tailwindMain(convertedSelection, {
                ...userPluginSettings,
                tailwindGenerationMode:
                  language === "tailwind_jsx" ? "jsx" : "html",
              }),
              language: "HTML",
            },
            // {
            //   title: "Style",
            //   code: tailwindMain(convertedSelection, defaultPluginSettings),
            //   language: "HTML",
            // },
            {
              title: "Tailwind Colors",
              code: (await retrieveGenericSolidUIColors("Tailwind"))
                .map((d) => {
                  let str = `${d.hex};`;
                  if (d.colorName !== d.hex) {
                    str += ` // ${d.colorName}`;
                  }
                  if (d.meta) {
                    str += ` (${d.meta})`;
                  }
                  return str;
                })
                .join("\n"),
              language: "JAVASCRIPT",
            },
            {
              title: "Text Styles",
              code: tailwindCodeGenTextStyles(),
              language: "HTML",
            },
          ];
        case "flutter":
          return [
            {
              title: "Code",
              code: flutterMain(convertedSelection, {
                ...userPluginSettings,
                flutterGenerationMode: "snippet",
              }),
              language: "SWIFT",
            },
            {
              title: "Text Styles",
              code: flutterCodeGenTextStyles(),
              language: "SWIFT",
            },
          ];
        case "swiftUI":
          return [
            {
              title: "SwiftUI",
              code: swiftuiMain(convertedSelection, {
                ...userPluginSettings,
                swiftUIGenerationMode: "snippet",
              }),
              language: "SWIFT",
            },
            {
              title: "Text Styles",
              code: swiftUICodeGenTextStyles(),
              language: "SWIFT",
            },
          ];
        // case "compose":
        //   return [
        //     {
        //       title: "Jetpack Compose",
        //       code: composeMain(convertedSelection, {
        //         ...userPluginSettings,
        //         composeGenerationMode: "snippet",
        //       }),
        //       language: "KOTLIN",
        //     },
        //     {
        //       title: "Text Styles",
        //       code: composeCodeGenTextStyles(),
        //       language: "KOTLIN",
        //     },
        //   ];
        default:
          break;
      }

      const blocks: CodegenResult[] = [];
      return blocks;
    },
  );
};

switch (figma.mode) {
  case "default":
  case "inspect":
    console.log("[DEBUG] Starting plugin in", figma.mode, "mode");
    standardMode();
    break;
  case "codegen":
    console.log("[DEBUG] Starting plugin in codegen mode");
    codegenMode();
    break;
  default:
    console.log("[DEBUG] Unknown plugin mode:", figma.mode);
    break;
}
