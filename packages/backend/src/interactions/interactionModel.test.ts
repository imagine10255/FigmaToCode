import test from "node:test";
import assert from "node:assert/strict";
import {
  collectCarouselAttributes,
  collectInteractionAttributes,
  collectInteractionModel,
  collectNavigateHelpPageSequences,
  normalizeReaction,
  serializeInteractionModel,
} from "./interactionModel.ts";
import {
  interactionRuntimeScript,
  renderInteractionInitScript,
  renderInteractionScripts,
  withPx2vwRatioScript,
} from "./interactionRuntime.ts";
import { triggerTypeToDomEvent } from "./triggerMapping.ts";

test("normalizes reactions with the current actions array", () => {
  const reaction = normalizeReaction("button-a", "frame-a", {
    trigger: { type: "ON_CLICK" },
    actions: [
      {
        type: "NODE",
        destinationId: "frame-b",
        navigation: "NAVIGATE",
      },
    ],
  });

  assert.deepEqual(reaction, {
    sourceId: "button-a",
    sourcePageId: "frame-a",
    trigger: { type: "ON_CLICK" },
    actions: [
      {
        type: "NODE",
        destinationId: "frame-b",
        navigation: "NAVIGATE",
      },
    ],
  });
});

test("normalizes legacy singular action reactions", () => {
  const reaction = normalizeReaction("button-a", "frame-a", {
    trigger: { type: "ON_CLICK" },
    action: {
      type: "URL",
      url: "https://example.com",
    },
  });

  assert.equal(reaction?.actions.length, 1);
  assert.deepEqual(reaction?.actions[0], {
    type: "URL",
    url: "https://example.com",
  });
});

test("maps supported prototype triggers to DOM events", () => {
  assert.equal(triggerTypeToDomEvent({ type: "ON_CLICK" }), "click");
  assert.equal(triggerTypeToDomEvent({ type: "ON_PRESS" }), "click");
  assert.equal(triggerTypeToDomEvent({ type: "ON_HOVER" }), "mouseenter");
  assert.equal(triggerTypeToDomEvent({ type: "MOUSE_LEAVE" }), "mouseleave");
  assert.equal(triggerTypeToDomEvent({ type: "ON_DRAG" }), "pointerdown");
  assert.equal(triggerTypeToDomEvent({ type: "AFTER_TIMEOUT" }), null);
});

test("serializes an interaction model as readable JSON", () => {
  const model = collectInteractionModel([
    {
      id: "frame-a",
      name: "Frame A",
      type: "FRAME",
      width: 320,
      height: 240,
      children: [],
    },
  ] as any);

  assert.match(serializeInteractionModel(model), /"version": 1/);
  assert.match(serializeInteractionModel(model), /"initialPageId": "frame-a"/);
});

test("fixture model emits click to navigate wiring", () => {
  const model = collectInteractionModel([
    {
      id: "frame-a",
      name: "Frame A",
      type: "FRAME",
      width: 320,
      height: 240,
      children: [
        {
          id: "button-a",
          name: "Button",
          type: "RECTANGLE",
          width: 80,
          height: 32,
          prototypeReactions: [
            {
              trigger: { type: "ON_CLICK" },
              actions: [
                {
                  type: "NODE",
                  destinationId: "frame-b",
                  navigation: "NAVIGATE",
                  transition: { type: "DISSOLVE", duration: 200 },
                },
              ],
            },
          ],
          children: [],
        },
      ],
    },
    {
      id: "frame-b",
      name: "Frame B",
      type: "FRAME",
      width: 320,
      height: 240,
      children: [],
    },
  ] as any);

  const scripts = renderInteractionScripts(model);

  assert.equal(model.reactions[0].sourceId, "button-a");
  assert.equal(model.reactions[0].actions[0].destinationId, "frame-b");
  assert.match(scripts, /"ON_CLICK": "click"/);
  assert.match(scripts, /showPage\(action\.destinationId/);
  assert.match(scripts, /"destinationId": "frame-b"/);
});

test("runtime omits handlers that P1 external script does not need", () => {
  assert.doesNotMatch(interactionRuntimeScript, /state\.variables/);
  assert.doesNotMatch(interactionRuntimeScript, /SET_VARIABLE/);
  assert.doesNotMatch(interactionRuntimeScript, /CONDITIONAL/);
  assert.doesNotMatch(interactionRuntimeScript, /evaluateExpression/);
  assert.doesNotMatch(interactionRuntimeScript, /data-fig-overlay-root/);
  assert.doesNotMatch(interactionRuntimeScript, /schedulePageTimeouts/);
  assert.doesNotMatch(interactionRuntimeScript, /directionOffset/);
});

test("P1 external script output includes px2vw bootstrap and trimmed Swiper runtime", () => {
  const script = withPx2vwRatioScript(interactionRuntimeScript);
  const scriptWithFileNewline = `${script}\n`;

  assert.equal(script.length, 58235);
  assert.equal(scriptWithFileNewline.length, 58236);
  assert.match(script, /function getFigmaInteractionModel/);
  assert.match(script, /function updatePx2VwRatio/);
  assert.match(script, /window\.innerWidth \/ 1440/);
  assert.match(script, /function initializeFigmaInteractions/);
  assert.match(script, /autoHeight: true/);
  assert.match(script, /slidesPerView: "auto"/);
  assert.doesNotMatch(
    script,
    /initializeFigmaInteractions\(getFigmaInteractionModel\(\)\);/,
  );
  // 宿主入口：script.js 不自動執行，由宿主呼叫 figmaHelp.mount(model)
  assert.match(script, /window\.figmaHelp = \{\n  mount: function \(model\)/);
  assert.match(script, /document\.__figmaDelegatedNavigateHandler/);
  assert.doesNotMatch(script, /__figmaDelegatedNavigateBound/);
  assert.doesNotMatch(script, /dragstart/);
  assert.doesNotMatch(script, /touchStartPreventDefault/);
  assert.doesNotMatch(script, /swiper\.updateSize\(\)/);
  assert.doesNotMatch(script, /activeIndexChange/);
  assert.doesNotMatch(script, /touchEnd/);

  assert.equal(
    renderInteractionInitScript({ includePx2vwRatio: true }),
    [
      "function runFigmaInteractionInit() {",
      "  updatePx2VwRatio();",
      "  window.addEventListener('resize', updatePx2VwRatio);",
      "  ",
      "  initializeFigmaInteractions(getFigmaInteractionModel());",
      "}",
      "",
      'if (document.readyState === "loading") {',
      '  document.addEventListener("DOMContentLoaded", runFigmaInteractionInit, { once: true });',
      "} else {",
      "  runFigmaInteractionInit();",
      "}",
    ].join("\n"),
  );
});

test("change-to keeps the original instance shell for template variants", () => {
  const scripts = renderInteractionScripts({
    version: 1,
    initialPageId: null,
    pages: [],
    nodes: [
      {
        id: "instance-a",
        name: "Carousel",
        type: "INSTANCE",
        pageId: null,
        parentId: null,
        width: 830,
        height: 380,
        x: 0,
        y: 0,
      },
      {
        id: "variant-b",
        name: "Property 1=b",
        type: "COMPONENT",
        pageId: "variant-b",
        parentId: null,
        width: 830,
        height: 380,
        x: 0,
        y: 0,
      },
    ],
    reactions: [
      {
        sourceId: "instance-a",
        sourcePageId: null,
        trigger: { type: "ON_CLICK" },
        actions: [
          {
            type: "NODE",
            destinationId: "variant-b",
            navigation: "CHANGE_TO",
          },
        ],
      },
    ],
  });

  assert.match(scripts, /target\.innerHTML = destination\.innerHTML/);
  assert.match(scripts, /data-fig-current-variant-id/);
  assert.doesNotMatch(scripts, /target\.replaceWith\(destination\)/);
});

test("change-to runtime animates smart-animate variants", () => {
  const scripts = renderInteractionScripts({
    version: 1,
    initialPageId: null,
    pages: [],
    nodes: [],
    reactions: [
      {
        sourceId: "button-right",
        sourcePageId: null,
        trigger: { type: "ON_CLICK" },
        actions: [
          {
            type: "NODE",
            destinationId: "variant-b",
            navigation: "CHANGE_TO",
            transition: {
              type: "SMART_ANIMATE",
              duration: 1,
              easing: { type: "SLOW" },
            },
          },
        ],
      },
      {
        sourceId: "carousel",
        sourcePageId: null,
        trigger: { type: "ON_DRAG" },
        actions: [
          {
            type: "NODE",
            destinationId: "variant-c",
            navigation: "CHANGE_TO",
          },
        ],
      },
    ],
  });

  assert.match(scripts, /animateChangeTo/);
  assert.match(scripts, /findChangeViewportPair/);
  assert.match(scripts, /data-fig-change-viewport/);
  assert.doesNotMatch(scripts, /data-fig-drag-viewport/);
  assert.match(scripts, /isControlLikeLayer/);
  assert.doesNotMatch(scripts, /dragstart/);
  assert.match(scripts, /ensureSwiperLoaded/);
  assert.doesNotMatch(scripts, /swiper-bundle\.min\.js/);
  assert.match(scripts, /initFigmaSwiperCarousels/);
  assert.match(scripts, /function getFigmaInteractionModel/);
  assert.match(scripts, /function initializeFigmaInteractions/);
  assert.match(
    scripts,
    /initializeFigmaInteractions\(getFigmaInteractionModel\(\)\);/,
  );
  assert.doesNotMatch(scripts, /__figmaSwiperDiagnostics/);
  assert.doesNotMatch(scripts, /__figmaInteractionDiagnostics/);
  assert.doesNotMatch(scripts, /__figmaInteractionModel/);
  assert.match(scripts, /bindDelegatedNavigateReactions/);
  assert.match(scripts, /new SwiperConstructor/);
  assert.match(scripts, /autoHeight: true/);
  assert.match(scripts, /slidesPerView: "auto"/);
  assert.doesNotMatch(scripts, /allowTouchMove: true/);
  assert.doesNotMatch(scripts, /loop: false/);
  assert.doesNotMatch(scripts, /preventInteractionOnTransition: false/);
  assert.doesNotMatch(scripts, /simulateTouch: true/);
  assert.doesNotMatch(scripts, /touchStartPreventDefault: false/);
  assert.doesNotMatch(scripts, /watchOverflow: false/);
  assert.doesNotMatch(scripts, /swiperOptions\.width/);
  assert.doesNotMatch(scripts, /swiper\.updateSize\(\)/);
  assert.match(scripts, /viewport\.cloneNode\(false\)/);
  assert.match(scripts, /sourcePagination/);
  assert.match(scripts, /getActiveSwiperSlideRoot/);
  assert.doesNotMatch(scripts, /activeIndexChange/);
  assert.match(
    scripts,
    /templatePage\.setAttribute\("data-fig-page", pageId\)/,
  );
  assert.doesNotMatch(scripts, /type: "INSTANT"/);
  assert.match(scripts, /usedIndexes/);
  assert.match(scripts, /root\.setAttribute\("data-fig-carousel"/);
  assert.match(scripts, /root\.setAttribute\("data-fig-carousel-index"/);
  assert.doesNotMatch(scripts, /getDirectionalChangeAction/);
  assert.match(scripts, /inferNodeDirection/);
  assert.match(scripts, /runtimeTemplateById/);
  assert.match(scripts, /buildLinearDragChain/);
  assert.doesNotMatch(scripts, /cloneActionWithDestination/);
  assert.doesNotMatch(scripts, /createDragChangeState/);
  assert.doesNotMatch(scripts, /finishDragChangeState/);
  assert.doesNotMatch(scripts, /document\.addEventListener\("pointermove"/);
  assert.match(scripts, /translate3d/);
  assert.doesNotMatch(scripts, /bindDragReaction/);
  assert.doesNotMatch(
    scripts,
    /Math\.max\(Math\.abs\(deltaX\), Math\.abs\(deltaY\)\) < 24/,
  );
  assert.doesNotMatch(scripts, /setPointerCapture/);
  assert.doesNotMatch(
    scripts,
    /target\.__figmaChangeToAnimating = false;\n      commitChangeTo\(target, destination, destinationId\);\n      return;/,
  );
  assert.doesNotMatch(scripts, /function commitSwiperSlide/);
  assert.doesNotMatch(scripts, /commitSwiperSlide\(root, slideRoot\)/);
});

test("collects carousel export attributes from change-to variants", () => {
  const model = collectInteractionModel([
    {
      id: "carousel-a",
      name: "Carousel",
      type: "INSTANCE",
      width: 830,
      height: 380,
      children: [
        {
          id: "viewport-a",
          name: "Frame",
          type: "FRAME",
          parent: { id: "carousel-a" },
          width: 830,
          height: 380,
          x: 0,
          y: 0,
          children: [],
        },
        {
          id: "next-a",
          name: "btn_right",
          type: "INSTANCE",
          parent: { id: "carousel-a" },
          width: 65,
          height: 135,
          x: 825,
          y: 87,
          prototypeReactions: [
            {
              trigger: { type: "ON_CLICK" },
              actions: [
                {
                  type: "NODE",
                  destinationId: "carousel-b",
                  navigation: "CHANGE_TO",
                },
              ],
            },
          ],
          children: [],
        },
      ],
    },
    {
      id: "carousel-b",
      name: "Property 1=b",
      type: "COMPONENT",
      width: 830,
      height: 380,
      prototypeReactions: [
        {
          trigger: { type: "ON_DRAG" },
          actions: [
            {
              type: "NODE",
              destinationId: "carousel-c",
              navigation: "CHANGE_TO",
            },
          ],
        },
      ],
      children: [
        {
          id: "viewport-b",
          name: "Frame",
          type: "FRAME",
          parent: { id: "carousel-b" },
          width: 830,
          height: 380,
          x: 0,
          y: 0,
          children: [],
        },
      ],
    },
    {
      id: "carousel-c",
      name: "Property 1=c",
      type: "COMPONENT",
      width: 830,
      height: 380,
      children: [],
    },
  ] as any);

  const attributes = collectCarouselAttributes(model);

  assert.equal(attributes["carousel-a"]["fig-carousel"], "carousel-a");
  assert.equal(attributes["carousel-a"]["fig-carousel-root"], true);
  assert.equal(attributes["carousel-a"]["fig-carousel-slide"], true);
  assert.equal(attributes["carousel-b"]["fig-carousel-index"], "1");
  assert.equal(attributes["viewport-a"]["fig-carousel-viewport"], true);
  assert.equal(attributes["next-a"]["fig-carousel-next"], true);
});

const navigate = (destinationId: string, type = "ON_CLICK") => [
  {
    trigger: { type },
    actions: [{ type: "NODE", destinationId, navigation: "NAVIGATE" }],
  },
];

// P4-1 → P4-2 → P4-3：每個 frame 各放一個「加押特色」instance，用 Navigate 翻頁（不是 Change to）
const navigateHelpFrame = (
  index: number,
  links: { next?: string; prev?: string },
) => {
  const frameId = `frame-${index}`;
  const rootId = `extra-${index}`;
  const children: any[] = [
    {
      id: `help-page-${index}`,
      name: "_HELP_PAGINATION",
      type: "FRAME",
      parent: { id: rootId },
      width: 90,
      height: 25,
      x: 370,
      y: 380,
      children: [],
    },
  ];

  if (links.next) {
    children.push({
      id: `next-${index}`,
      name: "_HELP_NAV_NEXT",
      type: "INSTANCE",
      parent: { id: rootId },
      width: 58,
      height: 84,
      x: 770,
      y: 150,
      prototypeReactions: navigate(links.next),
      children: [],
    });
  }

  if (links.prev) {
    children.push({
      id: `prev-${index}`,
      name: "_HELP_NAV_PREV",
      type: "INSTANCE",
      parent: { id: rootId },
      width: 58,
      height: 84,
      x: 3,
      y: 150,
      prototypeReactions: navigate(links.prev),
      children: [],
    });
  }

  return {
    id: frameId,
    name: `P4-${index}`,
    type: "FRAME",
    width: 960,
    height: 540,
    children: [
      {
        id: `tab-${index}`,
        name: "04_加押特色",
        type: "INSTANCE",
        parent: { id: frameId },
        width: 180,
        height: 60,
        x: 408,
        y: 37,
        // 分頁籤：每一頁都跳回第一頁，不能被當成翻頁
        prototypeReactions: navigate("frame-1"),
        children: [],
      },
      {
        id: rootId,
        name: "加押特色",
        type: "INSTANCE",
        parent: { id: frameId },
        width: 830,
        height: 380,
        x: 65,
        y: 87,
        prototypeReactions: links.next ? navigate(links.next, "ON_DRAG") : [],
        children,
      },
    ],
  };
};

test("collects help page order from frames chained by navigate", () => {
  const model = collectInteractionModel([
    navigateHelpFrame(1, { next: "frame-2" }),
    navigateHelpFrame(2, { next: "frame-3", prev: "frame-1" }),
    navigateHelpFrame(3, { prev: "frame-2" }),
  ] as any);

  const sequence = ["frame-1", "frame-2", "frame-3"];
  assert.deepEqual(collectNavigateHelpPageSequences(model), {
    "help-page-1": sequence,
    "help-page-2": sequence,
    "help-page-3": sequence,
  });

  const attributes = collectInteractionAttributes(model);
  assert.equal(
    attributes["help-page-2"]["fig-help-page-sequence"],
    "frame-1 frame-2 frame-3",
  );
  assert.equal(attributes["extra-1"]?.["fig-carousel"], undefined);
});

test("navigate help page order works with next buttons only", () => {
  const model = collectInteractionModel([
    navigateHelpFrame(2, { next: "frame-3" }),
    navigateHelpFrame(1, { next: "frame-2" }),
    navigateHelpFrame(3, {}),
  ] as any);

  assert.deepEqual(collectNavigateHelpPageSequences(model)["help-page-3"], [
    "frame-1",
    "frame-2",
    "frame-3",
  ]);
});

test("a help page with nowhere to page to is a single page of its own", () => {
  const model = collectInteractionModel([
    navigateHelpFrame(1, {}),
    navigateHelpFrame(2, {}),
  ] as any);

  assert.deepEqual(collectNavigateHelpPageSequences(model), {
    "help-page-1": ["frame-1"],
    "help-page-2": ["frame-2"],
  });
  assert.equal(
    collectInteractionAttributes(model)["help-page-1"]["fig-help-page-sequence"],
    "frame-1",
  );
});

test("a page number next to a swiper carousel is not treated as a single page", () => {
  const variant = (id: string, type: string, parentId?: string, next?: string) => ({
    id,
    name: id,
    type,
    ...(parentId ? { parent: { id: parentId } } : {}),
    width: 830,
    height: 380,
    prototypeReactions: next
      ? [
          {
            trigger: { type: "ON_DRAG" },
            actions: [
              { type: "NODE", destinationId: next, navigation: "CHANGE_TO" },
            ],
          },
        ]
      : [],
    children: [],
  });
  const frame: any = navigateHelpFrame(1, {});
  frame.children.push(variant("carousel-a", "INSTANCE", "frame-1", "carousel-b"));
  const model = collectInteractionModel([
    frame,
    variant("carousel-b", "COMPONENT"),
  ] as any);

  assert.deepEqual(collectNavigateHelpPageSequences(model), {});
});

test("a carousel left with one slide still shows its page number", () => {
  assert.match(
    interactionRuntimeScript,
    /if \(slideRoots\.length < 2\) \{\n\s+markSinglePageCarousel\(root\);\n\s+return;/,
  );
});

test("runtime fills navigate help pages from the current frame", () => {
  assert.match(interactionRuntimeScript, /data-fig-help-page-sequence/);
  assert.match(interactionRuntimeScript, /transitionPages\(previousPage, nextPage, backward\);\n    \}\n\s+syncNavigateHelpPages\(\);/);
  assert.match(interactionRuntimeScript, /split\(\/\\s\+\/\)/);
});

test("page switching always animates, whatever the Figma prototype transition says", () => {
  // 時間與曲線固定，Navigate / CHANGE_TO / swiper 共用
  assert.match(interactionRuntimeScript, /var PAGE_TRANSITION_DURATION = 420;/);
  assert.match(interactionRuntimeScript, /var PAGE_TRANSITION_EASING = "ease";/);
  assert.match(interactionRuntimeScript, /speed: PAGE_TRANSITION_DURATION/);

  // runtime 不再讀 Figma 的轉場設定（Instant、時間、曲線）
  assert.doesNotMatch(interactionRuntimeScript, /action\.transition/);
  assert.doesNotMatch(interactionRuntimeScript, /"INSTANT"/);
  assert.doesNotMatch(interactionRuntimeScript, /normalizeDuration/);
  assert.doesNotMatch(interactionRuntimeScript, /easingToCSS/);

  // Navigate：新舊兩頁在裁切框裡左右推移，不用淡入淡出
  assert.match(interactionRuntimeScript, /data-fig-page-transition/);
  assert.match(
    interactionRuntimeScript,
    /var transitionValue = "transform " \+ PAGE_TRANSITION_DURATION \+ "ms " \+ PAGE_TRANSITION_EASING;/,
  );
  assert.match(
    interactionRuntimeScript,
    /toLayer\.style\.transform = "translate3d\(" \+ \(backward \? "-100%" : "100%"\) \+ ", 0, 0\)";/,
  );
  assert.doesNotMatch(interactionRuntimeScript, /"opacity "/);
  assert.match(
    interactionRuntimeScript,
    /window\.setTimeout\(finishPageTransition, PAGE_TRANSITION_DURATION\)/,
  );

  // CHANGE_TO：沒有「不設轉場就直接換」的分支
  assert.match(
    interactionRuntimeScript,
    /function animateChangeTo\(target, destination, destinationId, sourceId\) \{\n    var duration = PAGE_TRANSITION_DURATION;/,
  );
});

test("page slide direction follows the help page order, then the frame position on the canvas", () => {
  assert.match(
    interactionRuntimeScript,
    /function isBackwardPage\(fromId, toId, source\)/,
  );
  assert.match(
    interactionRuntimeScript,
    /if \(fromIndex >= 0 && toIndex >= 0\) return toIndex < fromIndex;/,
  );
  assert.match(interactionRuntimeScript, /return to\.x < from\.x;/);
  assert.match(
    interactionRuntimeScript,
    /var backward = isBackwardPage\(currentPageId, resolvedPageId, source\);\n    currentPageId = resolvedPageId;/,
  );
});

test("a page transition left over from a previous mount is finished before the next one", () => {
  assert.match(interactionRuntimeScript, /document\.__figmaPageTransition = null;/);
  // 宿主已經換掉整份 html 時（記號不在了），舊的內容不放回去
  assert.match(interactionRuntimeScript, /if \(state\.marker\.isConnected\) \{/);
  assert.match(
    interactionRuntimeScript,
    /finishPageTransition\(\);\n  refreshPages\(\);\n  getPages\(\)\.forEach/,
  );
});

test("only the layer marked _HELP_CONTENT slides; tabs and frame swap without animation", () => {
  assert.match(
    interactionRuntimeScript,
    /var HELP_CONTENT_SELECTOR = '\[data-layer="_HELP_CONTENT"\]';/,
  );
  // 兩頁都有標才只滑內容區，否則整頁滑
  assert.match(
    interactionRuntimeScript,
    /var contentOnly = Boolean\(fromContent && toPage\.querySelector\(HELP_CONTENT_SELECTOR\)\);/,
  );
  assert.match(
    interactionRuntimeScript,
    /if \(contentOnly\) setPageVisible\(fromPage, false\);\n    setPageVisible\(toPage, true\);/,
  );
  // 內容區已經是 swiper 時滑的是 swiper；新頁的輪播在開始滑之前先初始化
  assert.match(interactionRuntimeScript, /content\.closest\("\.figma-swiper"\) \|\| content/);
  assert.match(
    interactionRuntimeScript,
    /initFigmaSwiperRoots\(carouselRoots, window\.Swiper\);\n    \}\n\n    var toElement = contentOnly \? findHelpContent\(toPage\) : toPage;/,
  );
});

test("clicking a tab inside _HELP_TABS switches the page instantly, without sliding", () => {
  assert.match(
    interactionRuntimeScript,
    /var HELP_TABS_SELECTOR = '\[data-layer="_HELP_TABS"\]';/,
  );
  assert.match(
    interactionRuntimeScript,
    /if \(source && typeof source\.closest === "function" && source\.closest\(HELP_TABS_SELECTOR\)\) \{\n      finishPageTransition\(\);\n      setPageVisible\(previousPage, false\);\n      setPageVisible\(nextPage, true\);\n    \} else \{\n      transitionPages\(previousPage, nextPage, backward\);/,
  );
  // 點擊來源要一路傳進 showPage，才分得出是不是頁籤
  assert.match(interactionRuntimeScript, /showPage\(action\.destinationId, current\);/);
  // 頁籤不滑動，就不需要依頁籤位置算方向
  assert.doesNotMatch(interactionRuntimeScript, /clickedTab/);
});

test("_HELP_PAGINATION is the page number layer; _HELP_CONTENT is the carousel viewport", () => {
  const slide = (id: string, type: string, next?: string) => ({
    id,
    name: id,
    type,
    width: 830,
    height: 380,
    children: [
      {
        id: `${id}-content`,
        name: "_HELP_CONTENT",
        type: "FRAME",
        parent: { id },
        width: 830,
        height: 380,
        x: 0,
        y: 0,
        children: [],
      },
      {
        id: `${id}-pager`,
        name: "_HELP_PAGINATION",
        type: "FRAME",
        parent: { id },
        width: 120,
        height: 40,
        x: 355,
        y: 340,
        children: [],
      },
      {
        id: `${id}-next`,
        name: "_HELP_NAV_NEXT",
        type: "INSTANCE",
        parent: { id },
        width: 65,
        height: 135,
        x: 825,
        y: 87,
        prototypeReactions: next
          ? [
              {
                trigger: { type: "ON_CLICK" },
                actions: [
                  { type: "NODE", destinationId: next, navigation: "CHANGE_TO" },
                ],
              },
            ]
          : [],
        children: [],
      },
    ],
  });
  const model = collectInteractionModel([
    slide("carousel-a", "INSTANCE", "carousel-b"),
    slide("carousel-b", "COMPONENT"),
  ] as any);

  const attributes = collectCarouselAttributes(model);

  assert.equal(attributes["carousel-a-content"]["fig-carousel-viewport"], true);
  assert.equal(attributes["carousel-a-content"]["fig-carousel-pagination"], undefined);
  assert.equal(attributes["carousel-a-pager"]["fig-carousel-pagination"], true);
  assert.equal(attributes["carousel-a-next"]["fig-carousel-next"], true);

  // 頁碼只認 _HELP_PAGINATION，舊名稱 _HELP_PAGE 不再使用
  assert.match(
    interactionRuntimeScript,
    /var HELP_PAGE_SELECTOR = '\[data-layer="_HELP_PAGINATION"\]';/,
  );
  assert.doesNotMatch(interactionRuntimeScript, /_HELP_PAGE(?![A-Z_])/);
});

test("_HELP_SLIDE_INFO sits outside the carousel content and follows the current slide", () => {
  // variant 加大來放 RTP 提示：內容區不再貼齊左上角，仍然是輪播的內容區
  const slide = (id: string, type: string, next?: string) => ({
    id,
    name: id,
    type,
    width: 830,
    height: 466,
    children: [
      {
        id: `${id}-info`,
        name: "_HELP_SLIDE_INFO",
        type: "INSTANCE",
        parent: { id },
        width: 830,
        height: 240,
        x: 0,
        y: 0,
        children: [],
      },
      {
        id: `${id}-content`,
        name: "_HELP_CONTENT",
        type: "FRAME",
        parent: { id },
        width: 830,
        height: 380,
        x: 0,
        y: 86,
        children: [],
      },
      {
        id: `${id}-next`,
        name: "_HELP_NAV_NEXT",
        type: "INSTANCE",
        parent: { id },
        width: 65,
        height: 135,
        x: 825,
        y: 173,
        prototypeReactions: next
          ? [
              {
                trigger: { type: "ON_CLICK" },
                actions: [
                  { type: "NODE", destinationId: next, navigation: "CHANGE_TO" },
                ],
              },
            ]
          : [],
        children: [],
      },
    ],
  });
  const attributes = collectCarouselAttributes(
    collectInteractionModel([
      slide("carousel-a", "INSTANCE", "carousel-b"),
      slide("carousel-b", "COMPONENT"),
    ] as any),
  );

  assert.equal(attributes["carousel-a-content"]["fig-carousel-viewport"], true);
  assert.equal(attributes["carousel-a-info"], undefined);

  assert.match(
    interactionRuntimeScript,
    /var HELP_SLIDE_INFO_LAYER = "_HELP_SLIDE_INFO";/,
  );
  // 每一張的那一份都搬進輪播根節點，只顯示目前那一張的
  assert.match(
    interactionRuntimeScript,
    /getSlideInfoLayers\(isCurrentSlide \? root : slideRoot\)\.forEach\(function \(element\) \{\n        if \(!isCurrentSlide\) root\.appendChild\(element\);/,
  );
  assert.match(
    interactionRuntimeScript,
    /info\.element\.style\.display = info\.slideId === activeSlideId \? info\.display : "none";/,
  );
});

test("_HELP_NAV_PREV / _HELP_NAV_NEXT set the slide direction and fade to 30% with nowhere to go", () => {
  assert.match(
    interactionRuntimeScript,
    /var HELP_NAV_SELECTOR = '\[data-layer="_HELP_NAV_PREV"\], \[data-layer="_HELP_NAV_NEXT"\]';/,
  );
  assert.match(
    interactionRuntimeScript,
    /if \(navControl\) return navControl\.getAttribute\("data-layer"\) === HELP_NAV_PREV_LAYER;/,
  );
  // 沒接互動、連回自己這一頁、或目的頁被宿主刪掉，都算沒有上一頁 / 下一頁
  assert.match(
    interactionRuntimeScript,
    /return destinationPageId !== pageId && hasExportedPage\(destinationPageId\);/,
  );
  assert.match(
    interactionRuntimeScript,
    /if \(hasDestination\) return;\n      control\.style\.opacity = "0\.3";\n      control\.style\.pointerEvents = "none";/,
  );
  // swiper 輪播裡的箭頭由 swiper 管，換頁 / 初始化 / CHANGE_TO 換完內容後都要重算
  assert.match(
    interactionRuntimeScript,
    /if \(control\.closest\("\[data-fig-swiper-ready\]"\)\) return;/,
  );
  assert.match(interactionRuntimeScript, /bindAllReactions\(\);\n    syncHelpNavControls\(\);/);
});
