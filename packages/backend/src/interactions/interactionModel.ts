import type {
  CarouselMetadata,
  InteractionAction,
  InteractionAttributesByNodeId,
  InteractionModel,
  InteractionNode,
  InteractionPage,
  InteractionReaction,
  InteractionTrigger,
} from "./interactionTypes";
import { HELP_PAGE_LAYER } from "./helpPageColors";

const pageNodeTypes = new Set([
  "FRAME",
  "COMPONENT",
  "INSTANCE",
  "COMPONENT_SET",
  "SECTION",
]);

const jsonClone = <T>(value: T): T => {
  if (value === null || value === undefined) {
    return value;
  }

  return JSON.parse(JSON.stringify(value)) as T;
};

export const serializePrototypeReactions = (reactions: unknown): unknown[] => {
  if (!Array.isArray(reactions)) {
    return [];
  }

  return reactions.map((reaction) => jsonClone(reaction));
};

const normalizeActions = (reaction: any): InteractionAction[] => {
  if (Array.isArray(reaction?.actions)) {
    return reaction.actions
      .filter((action: any) => action?.type)
      .map((action: any) => jsonClone(action));
  }

  if (reaction?.action?.type) {
    return [jsonClone(reaction.action)];
  }

  return [];
};

const normalizeTrigger = (trigger: any): InteractionTrigger | null => {
  if (!trigger?.type) {
    return null;
  }

  return jsonClone(trigger);
};

export const normalizeReaction = (
  sourceId: string,
  sourcePageId: string | null,
  reaction: unknown,
): InteractionReaction | null => {
  const trigger = normalizeTrigger((reaction as any)?.trigger);
  const actions = normalizeActions(reaction);

  if (!trigger || actions.length === 0) {
    return null;
  }

  return {
    sourceId,
    sourcePageId,
    trigger,
    actions,
  };
};

const isPageNode = (node: any, parentPageId: string | null) =>
  parentPageId === null && pageNodeTypes.has(node?.type);

const toInteractionPage = (node: any): InteractionPage => ({
  id: node.id,
  name: node.name || node.id,
  width: typeof node.width === "number" ? node.width : 0,
  height: typeof node.height === "number" ? node.height : 0,
});

const toInteractionNode = (
  node: any,
  pageId: string | null,
): InteractionNode => ({
  id: node.id,
  name: node.name || node.id,
  type: node.type || "UNKNOWN",
  pageId,
  parentId: node.parent?.id ?? null,
  width: typeof node.width === "number" ? node.width : undefined,
  height: typeof node.height === "number" ? node.height : undefined,
  x: typeof node.x === "number" ? node.x : undefined,
  y: typeof node.y === "number" ? node.y : undefined,
  ...(node.type === "INSTANCE" && typeof node.componentId === "string"
    ? { componentId: node.componentId }
    : {}),
});

export const collectInteractionModel = (
  sceneNodes: ReadonlyArray<SceneNode>,
): InteractionModel => {
  const pages: InteractionPage[] = [];
  const nodes: InteractionNode[] = [];
  const reactions: InteractionReaction[] = [];

  const visit = (node: any, inheritedPageId: string | null) => {
    if (!node?.id) {
      return;
    }

    const pageId = isPageNode(node, inheritedPageId)
      ? node.id
      : inheritedPageId;

    if (pageId === node.id) {
      pages.push(toInteractionPage(node));
    }

    nodes.push(toInteractionNode(node, pageId));

    const nodeReactions =
      Array.isArray(node.prototypeReactions) && node.prototypeReactions.length
        ? node.prototypeReactions
        : node.reactions;

    if (Array.isArray(nodeReactions)) {
      for (const reaction of nodeReactions) {
        const normalized = normalizeReaction(node.id, pageId, reaction);
        if (normalized) {
          reactions.push(normalized);
        }
      }
    }

    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        visit(child, pageId);
      }
    }
  };

  for (const node of sceneNodes) {
    visit(node, null);
  }

  return {
    version: 1,
    initialPageId: pages[0]?.id ?? null,
    pages,
    nodes,
    reactions,
  };
};

export const serializeInteractionModel = (model: InteractionModel): string =>
  JSON.stringify(model, null, 2);

export const collectInteractionDestinationIds = (
  sceneNodes: ReadonlyArray<SceneNode>,
): string[] => {
  const model = collectInteractionModel(sceneNodes);
  const ids = new Set<string>();

  for (const reaction of model.reactions) {
    for (const action of reaction.actions) {
      if (action.type === "NODE" && action.destinationId) {
        ids.add(action.destinationId);
      }
    }
  }

  return [...ids];
};

const getChangeActions = (reaction: InteractionReaction): InteractionAction[] =>
  reaction.actions.filter(
    (action) =>
      action.type === "NODE" &&
      action.navigation === "CHANGE_TO" &&
      Boolean(action.destinationId),
  );

const isClickTrigger = (reaction: InteractionReaction) =>
  reaction.trigger.type === "ON_CLICK" || reaction.trigger.type === "ON_PRESS";

const isForwardNode = (
  node: InteractionNode | undefined,
  rootWidth: number,
) => {
  const name = (node?.name || "").toLowerCase();

  if (
    name.includes("right") ||
    name.includes("next") ||
    name.includes("forward")
  ) {
    return true;
  }

  if (name.includes("left") || name.includes("prev") || name.includes("back")) {
    return false;
  }

  if (
    typeof node?.x === "number" &&
    typeof node.width === "number" &&
    rootWidth > 0
  ) {
    return node.x + node.width / 2 >= rootWidth / 2;
  }

  return true;
};

// 輪播的內容區，以及每一張各有一份、放在內容區外的說明（runtime 依目前那一張切換顯示）
const HELP_CONTENT_LAYER = "_HELP_CONTENT";
const HELP_SLIDE_INFO_LAYER = "_HELP_SLIDE_INFO";

const isControlLikeNode = (node: InteractionNode | undefined) => {
  const name = (node?.name || "").toLowerCase();

  return (
    name.includes("page") ||
    name.includes("pagination") ||
    name.includes("btn") ||
    name.includes("button") ||
    name.includes("arrow") ||
    name.includes("left") ||
    name.includes("right") ||
    name.includes("prev") ||
    name.includes("next")
  );
};

const isPaginationNode = (node: InteractionNode | undefined) => {
  const name = (node?.name || "").toLowerCase();
  return name.includes("page") || name.includes("pagination");
};

const isViewportCandidate = (
  node: InteractionNode | undefined,
  root: InteractionNode,
) => {
  if (!node || isControlLikeNode(node)) {
    return false;
  }

  const rootWidth = root.width ?? 0;
  const rootHeight = root.height ?? 0;
  const width = node.width ?? 0;
  const height = node.height ?? 0;
  const x = node.x ?? 0;
  const y = node.y ?? 0;

  return (
    width >= rootWidth * 0.45 &&
    height >= rootHeight * 0.45 &&
    Math.abs(x) <= Math.max(12, rootWidth * 0.08) &&
    Math.abs(y) <= Math.max(12, rootHeight * 0.08)
  );
};

const addRole = (
  roles: Record<string, Set<string>>,
  nodeId: string | undefined,
  role: string,
) => {
  if (!nodeId) return;
  roles[nodeId] = roles[nodeId] || new Set<string>();
  roles[nodeId].add(role);
};

export const collectCarouselMetadata = (
  model: InteractionModel,
): CarouselMetadata[] => {
  const nodeById = new Map(model.nodes.map((node) => [node.id, node]));
  const childrenByParent = new Map<string, InteractionNode[]>();

  for (const node of model.nodes) {
    if (!node.parentId) continue;
    const children = childrenByParent.get(node.parentId) || [];
    children.push(node);
    childrenByParent.set(node.parentId, children);
  }

  const forwardDestinationByRoot = new Map<string, string>();
  for (const reaction of model.reactions) {
    const source = nodeById.get(reaction.sourceId);
    if (!source) continue;
    const actions = getChangeActions(reaction);
    if (!actions.length) continue;

    if (reaction.trigger.type === "ON_DRAG") {
      forwardDestinationByRoot.set(
        reaction.sourceId,
        String(actions[0].destinationId),
      );
      continue;
    }

    if (!isClickTrigger(reaction) || !source.parentId) continue;
    const root = nodeById.get(source.parentId);
    if (!root || !isForwardNode(source, root.width ?? 0)) continue;
    forwardDestinationByRoot.set(
      source.parentId,
      String(actions[0].destinationId),
    );
  }

  const metadata: CarouselMetadata[] = [];
  const seenRoots = new Set<string>();

  for (const [rootId] of forwardDestinationByRoot) {
    if (seenRoots.has(rootId)) continue;

    const slides = [rootId];
    const visited = new Set(slides);
    let currentId = rootId;

    while (currentId) {
      const destinationId = forwardDestinationByRoot.get(currentId);
      if (!destinationId || visited.has(destinationId)) break;
      slides.push(destinationId);
      visited.add(destinationId);
      currentId = destinationId;
    }

    if (slides.length < 2) continue;
    slides.forEach((slideId) => seenRoots.add(slideId));

    const nodeRoles: Record<string, Set<string>> = {};
    const carouselId = slides[0];

    slides.forEach((slideId) => {
      const root = nodeById.get(slideId);
      addRole(nodeRoles, slideId, "root");
      addRole(nodeRoles, slideId, "slide");

      const children = childrenByParent.get(slideId) || [];
      // 有標 _HELP_CONTENT 就是它（variant 為了放 _HELP_SLIDE_INFO 加大時，內容區不會剛好貼齊左上角）；
      // 沒標才用位置與大小猜
      const viewport =
        children.find((child) => child.name === HELP_CONTENT_LAYER) ??
        children
          .filter(
            (child) =>
              root &&
              child.name !== HELP_SLIDE_INFO_LAYER &&
              isViewportCandidate(child, root),
          )
          .sort(
            (left, right) =>
              (right.width ?? 0) * (right.height ?? 0) -
              (left.width ?? 0) * (left.height ?? 0),
          )[0];
      addRole(nodeRoles, viewport?.id, "viewport");

      children
        .filter(isPaginationNode)
        .forEach((child) => addRole(nodeRoles, child.id, "pagination"));

      model.reactions
        .filter((reaction) => isClickTrigger(reaction))
        .forEach((reaction) => {
          const source = nodeById.get(reaction.sourceId);
          if (!source || source.parentId !== slideId) return;
          if (!getChangeActions(reaction).length) return;
          addRole(
            nodeRoles,
            source.id,
            isForwardNode(source, root?.width ?? 0) ? "next" : "prev",
          );
        });
    });

    metadata.push({
      id: carouselId,
      slides,
      nodeRoles: Object.fromEntries(
        Object.entries(nodeRoles).map(([nodeId, roles]) => [
          nodeId,
          [...roles] as CarouselMetadata["nodeRoles"][string],
        ]),
      ),
    });
  }

  return metadata;
};

export const collectCarouselAttributes = (
  model: InteractionModel,
): InteractionAttributesByNodeId => {
  const attributes: InteractionAttributesByNodeId = {};

  collectCarouselMetadata(model).forEach((carousel) => {
    carousel.slides.forEach((slideId, index) => {
      attributes[slideId] = {
        ...attributes[slideId],
        "fig-carousel": carousel.id,
        "fig-carousel-index": String(index),
        "fig-carousel-slide": true,
      };
    });

    Object.entries(carousel.nodeRoles).forEach(([nodeId, roles]) => {
      const nextAttributes = {
        ...attributes[nodeId],
        "fig-carousel": carousel.id,
      };

      roles.forEach((role) => {
        nextAttributes[`fig-carousel-${role}`] = true;
      });

      attributes[nodeId] = nextAttributes;
    });
  });

  return attributes;
};

const getNavigateActions = (
  reaction: InteractionReaction,
): InteractionAction[] =>
  reaction.actions.filter(
    (action) =>
      action.type === "NODE" &&
      action.navigation === "NAVIGATE" &&
      Boolean(action.destinationId),
  );

const helpRootTypes = new Set(["INSTANCE", "COMPONENT", "COMPONENT_SET"]);

/**
 * 用 Navigate 在多個 frame 之間翻頁的說明頁（例如 P4-1 → P4-2 → P4-3，每個 frame 各放一個
 * 「加押特色」instance），不會變成 swiper，_HELP_PAGINATION 也就拿不到頁碼。
 * 這裡依 _HELP_PAGINATION 所在元件裡的上一頁 / 下一頁（或拖曳）的 Navigate 目的地，
 * 把這些 frame 串成頁序，回傳 { _HELP_PAGINATION 節點 id: [frame id, ...] }。
 * 只收 _HELP_PAGINATION 所在元件內的控制項，分頁籤（tab）那類跳頁不會被算進來。
 * 沒有其他頁可翻的（該分頁籤只有一頁），頁序就是自己這一頁，頁碼顯示 01 / 01。
 */
export const collectNavigateHelpPageSequences = (
  model: InteractionModel,
): Record<string, string[]> => {
  const nodeById = new Map(model.nodes.map((node) => [node.id, node]));
  const pageIds = new Set(model.pages.map((page) => page.id));
  const carouselSlides = new Set(
    collectCarouselMetadata(model).flatMap((carousel) => carousel.slides),
  );
  const carouselPageIds = new Set(
    [...carouselSlides].map((slideId) => nodeById.get(slideId)?.pageId),
  );

  const resolvePageId = (destinationId: string) =>
    pageIds.has(destinationId)
      ? destinationId
      : nodeById.get(destinationId)?.pageId ?? null;

  const isDescendantOf = (nodeId: string, ancestorId: string) => {
    let current = nodeById.get(nodeId);
    while (current?.parentId) {
      if (current.parentId === ancestorId) return true;
      current = nodeById.get(current.parentId);
    }
    return false;
  };

  // _HELP_PAGINATION 所在的元件（最近的 instance / component），沒有就用所在的 frame
  const findHelpRoot = (node: InteractionNode) => {
    let current = node.parentId ? nodeById.get(node.parentId) : undefined;
    while (current) {
      if (helpRootTypes.has(current.type)) return current;
      if (!current.parentId) return current;
      current = nodeById.get(current.parentId);
    }
    return undefined;
  };

  const helpPagesByPage = new Map<
    string,
    { helpPage: InteractionNode; root: InteractionNode }[]
  >();
  for (const node of model.nodes) {
    if ((node.name || "").trim() !== HELP_PAGE_LAYER || !node.pageId) continue;
    const root = findHelpRoot(node);
    // 已經是 swiper 輪播的，頁碼由 swiper 計算
    if (!root || carouselSlides.has(root.id) || carouselSlides.has(node.pageId)) {
      continue;
    }
    const entries = helpPagesByPage.get(node.pageId) || [];
    entries.push({ helpPage: node, root });
    helpPagesByPage.set(node.pageId, entries);
  }

  const nextByPage = new Map<string, string>();
  const prevByPage = new Map<string, string>();

  for (const reaction of model.reactions) {
    const actions = getNavigateActions(reaction);
    if (!actions.length) continue;
    const source = nodeById.get(reaction.sourceId);
    const pageId = source?.pageId;
    if (!source || !pageId) continue;

    const destinationPageId = resolvePageId(String(actions[0].destinationId));
    if (!destinationPageId || destinationPageId === pageId) continue;
    if (!helpPagesByPage.has(destinationPageId)) continue;

    for (const { root } of helpPagesByPage.get(pageId) || []) {
      let forward: boolean | null = null;
      if (reaction.trigger.type === "ON_DRAG" && source.id === root.id) {
        forward = true;
      } else if (isClickTrigger(reaction) && isDescendantOf(source.id, root.id)) {
        forward = isForwardNode(source, root.width ?? 0);
      }
      if (forward === null) continue;

      const links = forward ? nextByPage : prevByPage;
      if (!links.has(pageId)) links.set(pageId, destinationPageId);
    }
  }

  // 只有單向連結時（例如第一頁沒有上一頁鈕）由另一個方向補回來
  nextByPage.forEach((to, from) => {
    if (!prevByPage.has(to)) prevByPage.set(to, from);
  });
  prevByPage.forEach((to, from) => {
    if (!nextByPage.has(to)) nextByPage.set(to, from);
  });

  const sequences: Record<string, string[]> = {};

  helpPagesByPage.forEach((entries, pageId) => {
    let first = pageId;
    const visitedBack = new Set([first]);
    while (prevByPage.has(first) && !visitedBack.has(prevByPage.get(first)!)) {
      first = prevByPage.get(first)!;
      visitedBack.add(first);
    }

    const sequence = [first];
    let current = first;
    while (nextByPage.has(current) && !sequence.includes(nextByPage.get(current)!)) {
      current = nextByPage.get(current)!;
      sequence.push(current);
    }

    if (!sequence.includes(pageId)) return;
    // 同一個 frame 裡有 swiper 輪播時，頁數以輪播為準，不能當成只有一頁
    if (sequence.length < 2 && carouselPageIds.has(pageId)) return;
    entries.forEach(({ helpPage }) => {
      sequences[helpPage.id] = sequence;
    });
  });

  return sequences;
};

/**
 * 匯出到 html 的互動屬性：swiper 輪播 + Navigate 串頁的 _HELP_PAGINATION 頁序
 * （data-fig-help-page-sequence，以空白分隔的 frame id，runtime 依目前所在 frame 算頁碼）。
 */
export const collectInteractionAttributes = (
  model: InteractionModel,
): InteractionAttributesByNodeId => {
  const attributes = collectCarouselAttributes(model);

  Object.entries(collectNavigateHelpPageSequences(model)).forEach(
    ([nodeId, sequence]) => {
      attributes[nodeId] = {
        ...attributes[nodeId],
        "fig-help-page-sequence": sequence.join(" "),
      };
    },
  );

  return attributes;
};
