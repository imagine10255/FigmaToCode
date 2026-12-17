// 字型 CDN（font-cdn 專案，https://img.3yjt.com/fonts/）。
// 匯出的獨立 html 自己從 CDN 載字型；GameHelper 只取 <head> 裡相對路徑的 css / js，
// 這裡的絕對網址它不會載，字型由它自己依語系載入。
export const FONT_CDN_ORIGIN = "https://img.3yjt.com";

// 每支語系 CSS 都含 Roboto，另外帶這個語系的字型；其他語系用 default.css（只有 Roboto）。
// 對應表同 font-cdn README 4.1。
const FONT_CDN_CSS_FAMILIES: [name: string, families: string[]][] = [
  ["cn", ["Noto Sans CJK SC"]],
  ["jp", ["Noto Sans CJK SC"]],
  ["cm", ["Noto Sans CJK TC"]],
  ["kr", ["Noto Sans CJK KR"]],
  ["mm", ["Pyidaungsu", "Pyidaungsu Numbers"]],
  ["th", ["Prompt"]],
  ["bd", ["Noto Sans Bengali"]],
];

const familiesOf = (cssName: string) =>
  FONT_CDN_CSS_FAMILIES.find(([name]) => name === cssName)?.[1] ?? [];

const collectFontFamilies = (text: string | undefined, declaration: RegExp) =>
  (text?.replace(/&quot;|&#39;|&apos;/g, "'").match(declaration) ?? []).flatMap(
    (match) =>
      match
        .replace(/^font-family\s*:\s*/i, "")
        .split(",")
        .map((name) =>
          name
            .trim()
            .replace(/^['"]+|['"]+$/g, "")
            .toLowerCase(),
        ),
  );

// 這一頁要載的字型 CSS 網址：
// 1. frame 名稱的語系（21008_cn → cn.css），跟 GameHelper 依語系載入的規則一樣
// 2. 頁面實際用到、但那支 CSS 沒有的 CDN 字型，補上有它的那一支
// 3. 都沒有就是 default.css（Roboto，匯出時每個 font-family 後面都會補 Roboto）
export const getFontCdnCssUrls = (
  language: string | undefined,
  html?: string,
  css?: string,
) => {
  const names: string[] = [];
  const normalizedLanguage = language?.toLowerCase();
  if (normalizedLanguage && familiesOf(normalizedLanguage).length > 0) {
    names.push(normalizedLanguage);
  }

  const usedFamilies = new Set([
    // html 的 font-family 寫在 style="…" 裡，遇到屬性的引號就結束
    ...collectFontFamilies(html, /font-family\s*:\s*[^;"<>}]+/gi),
    ...collectFontFamilies(css, /font-family\s*:\s*[^;{}]+/gi),
  ]);
  for (const [name, families] of FONT_CDN_CSS_FAMILIES) {
    const needed = families.some(
      (family) =>
        usedFamilies.has(family.toLowerCase()) &&
        !names.some((loaded) => familiesOf(loaded).includes(family)),
    );
    if (needed) {
      names.push(name);
    }
  }

  if (names.length === 0) {
    names.push("default");
  }
  return names.map((name) => `${FONT_CDN_ORIGIN}/fonts/css/${name}.css`);
};
