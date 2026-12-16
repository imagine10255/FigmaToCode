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

  assert.equal(script.length, 48531);
  assert.equal(scriptWithFileNewline.length, 48532);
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
  assert.match(scripts, /cubic-bezier\(0\.2, 0, 0, 1\)/);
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
      name: "_HELP_PAGE",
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

test("help pages without page navigation get no order", () => {
  const model = collectInteractionModel([
    navigateHelpFrame(1, {}),
    navigateHelpFrame(2, {}),
  ] as any);

  assert.deepEqual(collectNavigateHelpPageSequences(model), {});
});

test("runtime fills navigate help pages from the current frame", () => {
  assert.match(interactionRuntimeScript, /data-fig-help-page-sequence/);
  assert.match(interactionRuntimeScript, /transitionPages\(previousPage, nextPage\);\n\s+syncNavigateHelpPages\(\);/);
  assert.match(interactionRuntimeScript, /split\(\/\\s\+\/\)/);
});
