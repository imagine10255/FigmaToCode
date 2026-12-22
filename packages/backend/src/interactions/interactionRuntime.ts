import type { InteractionModel } from "./interactionTypes";

const escapeScriptJson = (value: string) =>
  value
    .replace(/</g, "\\u003C")
    .replace(/>/g, "\\u003E")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

export const interactionRuntimeCSS = `
[data-fig-page][hidden] {
  display: none !important;
}

[data-fig-id] {
  box-sizing: border-box;
}

[data-svg-wrapper] > svg {
  display: block;
  width: 100%;
  height: 100%;
}

.figma-swiper {
  display: block;
  overflow: hidden;
  position: relative;
  touch-action: pan-y;
  user-select: none;
  width: 100%;
  z-index: 1;
}

.figma-swiper .swiper-wrapper {
  box-sizing: content-box;
  display: flex;
  height: auto;
  position: relative;
  transition-property: transform;
  width: 100%;
  z-index: 1;
}

.figma-swiper .swiper-slide {
  display: block;
  height: auto;
  overflow: hidden;
  position: relative;
  flex-shrink: 0;
  width: 100%;
  transition-property: transform;
}

/* _HELP_PAGINATION 頁碼是圖片時，runtime 改放的系統字。顏色與字級由 --pager-* 帶入 */
.fig-help-pager {
  --_face-top: var(--pager-face-top, #fff);
  --_face-bottom: var(--pager-face-bottom, #e4d8ff);
  --_edge: var(--pager-edge, #4a1fb8);
  --_side: var(--pager-side, #2f1080);
  /* 陰影（厚度）大小倍率 */
  --_depth: var(--pager-depth, 1.25);
  display: inline-flex;
  align-items: center;
  font-family: var(--pager-font-family, "Roboto", "Arial Black", sans-serif);
  font-size: var(--pager-font-size, 20px);
  font-weight: var(--pager-font-weight, 900);
  line-height: 1;
  flex-shrink: 0;
  white-space: pre;
  transform: skewX(-8deg);
}

.fig-help-pager__num {
  position: relative;
  letter-spacing: .12em;
  /* 補回最後一個字後面多出的字距，讓文字視覺置中（::after 會繼承，兩層對齊） */
  text-indent: .12em;
  color: var(--_edge);
  -webkit-text-stroke: .0625em var(--_edge);
  text-shadow:
    0 calc(.016em * var(--_depth)) 0 var(--_edge),
    0 calc(.031em * var(--_depth)) 0 var(--_edge),
    0 calc(.047em * var(--_depth)) 0 var(--_edge),
    0 calc(.0625em * var(--_depth)) 0 var(--_side),
    calc(.016em * var(--_depth)) calc(.078em * var(--_depth)) 0 var(--_side);
}

/*
 * 字面漸層：::before 是底色（face-bottom），::after 是上色（face-top）並用 mask 往下淡出。
 * 不用 background-clip（text 裁切）—— Chrome 在特定縮放尺寸下會整個不畫（拉一點又出現）。
 */
.fig-help-pager__num::before,
.fig-help-pager__num::after {
  content: attr(data-text);
  position: absolute;
  top: 0;
  left: 0;
  -webkit-text-stroke: 0;
  text-shadow: none;
}

.fig-help-pager__num::before {
  color: var(--_face-bottom);
}

.fig-help-pager__num::after {
  color: var(--_face-top);
  -webkit-mask-image: linear-gradient(180deg, #000 55%, transparent 100%);
  mask-image: linear-gradient(180deg, #000 55%, transparent 100%);
}
`.trim();

export const interactionRuntimeScript = `
function getFigmaInteractionModel() {
  var modelElement = document.getElementById("figma-interaction-model");
  if (!modelElement) return null;

  return JSON.parse(modelElement.textContent || "{}");
}

function initializeFigmaInteractions(model) {
  if (!model) return;

  var nodeById = new Map((model.nodes || []).map(function (node) {
    return [node.id, node];
  }));
  var nodePageById = new Map((model.nodes || []).map(function (node) {
    return [node.id, node.pageId || null];
  }));
  var pageById = new Map();
  var currentPageId = model.initialPageId || null;
  var triggerEvents = {
  "ON_CLICK": "click",
  "ON_PRESS": "click"
};
  var runtimeTemplateById = new Map();
  var diagnostics = {
    bound: 0
  };

  function elementsByData(name) {
    return Array.prototype.slice.call(document.querySelectorAll("[" + name + "]"));
  }

  function findByData(name, value) {
    var elements = elementsByData(name);
    for (var index = 0; index < elements.length; index += 1) {
      if (elements[index].getAttribute(name) === value) {
        return elements[index];
      }
    }
    return null;
  }

  function findByDataWithin(root, name, value) {
    if (!root || !value) return null;
    if (root.getAttribute && root.getAttribute(name) === value) return root;
    return root.querySelector ? root.querySelector("[" + name + '="' + CSS.escape(value) + '"]') : null;
  }

  function getTemplateRoot(templateId) {
    var template = document.querySelector('template[data-fig-template="' + CSS.escape(templateId) + '"]');
    if (!template || !template.content || !template.content.firstElementChild) return null;
    var root = template.content.firstElementChild.cloneNode(true);
    root.removeAttribute("data-fig-page");
    return root;
  }

  function getPages() {
    return elementsByData("data-fig-page");
  }

  function refreshPages() {
    pageById.clear();
    getPages().forEach(function (page) {
      pageById.set(page.getAttribute("data-fig-page"), page);
    });
  }

  // 換頁一律帶過渡動畫，時間與曲線固定（與 swiper 一致）。
  // 不讀 Figma prototype 的轉場設定：設成 Instant 或沒設也照樣有動畫。
  var PAGE_TRANSITION_DURATION = 420;
  var PAGE_TRANSITION_EASING = "ease";

  function setPageVisible(page, visible) {
    if (!page) return;
    if (visible) {
      page.hidden = false;
      page.removeAttribute("aria-hidden");
    } else {
      page.hidden = true;
      page.setAttribute("aria-hidden", "true");
    }
  }

  // 美術在 Figma 用圖層名稱標記：
  // _HELP_CONTENT 是換頁時要滑動的內容區，_HELP_TABS 是頁籤列（點頁籤換頁不滑動），_HELP_NAV_PREV / _HELP_NAV_NEXT 是上一頁 / 下一頁鈕
  var HELP_CONTENT_SELECTOR = '[data-layer="_HELP_CONTENT"]';
  var HELP_TABS_SELECTOR = '[data-layer="_HELP_TABS"]';
  // 輪播每一張各有一份、放在內容區外的說明（例如加押倍數的 RTP 提示），換到哪一張就顯示哪一張的
  var HELP_SLIDE_INFO_LAYER = "_HELP_SLIDE_INFO";
  var HELP_NAV_PREV_LAYER = "_HELP_NAV_PREV";
  var HELP_NAV_SELECTOR = '[data-layer="_HELP_NAV_PREV"], [data-layer="_HELP_NAV_NEXT"]';

  // 進行中的換頁動畫掛在 document 上：宿主重新 mount 時也能收掉上一次留下的
  function finishPageTransition() {
    var state = document.__figmaPageTransition;
    if (!state) return;
    document.__figmaPageTransition = null;
    window.clearTimeout(state.timer);

    setPageVisible(state.fromPage, false);
    // 記號不在了代表宿主已經換掉整份 html：舊的內容不放回去
    if (state.marker.isConnected) {
      state.fromElement.style.cssText = state.fromCssText;
      state.marker.parentNode.insertBefore(state.fromElement, state.marker);
    }
    state.marker.remove();
    if (state.toElement && state.host.isConnected) {
      state.toElement.style.cssText = state.toCssText;
      state.host.parentNode.insertBefore(state.toElement, state.host);
    }
    state.host.remove();
  }

  function resolveDestinationPageId(destinationId) {
    return pageById.has(destinationId) ? destinationId : nodePageById.get(destinationId) || destinationId;
  }

  // 這個元素（含裡面的圖層）點了會去的地方
  function getClickDestinations(element) {
    var ids = Array.prototype.slice.call(element.querySelectorAll("[data-fig-id]")).concat(element).map(function (node) {
      return node.getAttribute("data-fig-id");
    });
    var destinations = [];
    (model.reactions || []).forEach(function (reaction) {
      if (ids.indexOf(reaction.sourceId) < 0 || !reaction.trigger) return;
      if (reaction.trigger.type !== "ON_CLICK" && reaction.trigger.type !== "ON_PRESS") return;
      (reaction.actions || []).forEach(function (action) {
        if (action && action.type === "NODE" && action.destinationId) destinations.push(action);
      });
    });
    return destinations;
  }

  // 上一頁 / 下一頁鈕沒有可以去的頁（沒接互動，或那一頁被宿主刪掉）就淡到 30% 且不能點。
  // swiper 輪播裡的由 swiper 依第一張 / 最後一張自己管
  function syncHelpNavControls() {
    Array.prototype.slice.call(document.querySelectorAll(HELP_NAV_SELECTOR)).forEach(function (control) {
      if (control.closest("[data-fig-swiper-ready]")) return;
      var page = control.closest("[data-fig-page]");
      var pageId = page ? page.getAttribute("data-fig-page") : null;
      var hasDestination = getClickDestinations(control).some(function (action) {
        var id = action.destinationId;
        if (action.navigation === "CHANGE_TO") {
          return runtimeTemplateById.has(id) || hasExportedPage(id) || Boolean(findByData("data-fig-id", id));
        }
        var destinationPageId = resolveDestinationPageId(id);
        return destinationPageId !== pageId && hasExportedPage(destinationPageId);
      });
      if (hasDestination) return;
      control.style.opacity = "0.3";
      control.style.pointerEvents = "none";
      control.style.cursor = "default";
    });
  }

  // 換頁方向：
  // 1. 點的是 _HELP_NAV_PREV / _HELP_NAV_NEXT 就照它
  // 2. 同一串說明頁看頁序
  // 3. 都沒有就看 frame 在 Figma 畫布上的位置（由左到右、由上到下）
  function isBackwardPage(fromId, toId, source) {
    var navControl = source && typeof source.closest === "function" ? source.closest(HELP_NAV_SELECTOR) : null;
    if (navControl) return navControl.getAttribute("data-layer") === HELP_NAV_PREV_LAYER;

    var helpPages = Array.prototype.slice.call(document.querySelectorAll(NAVIGATE_HELP_PAGE_SELECTOR));
    for (var index = 0; index < helpPages.length; index += 1) {
      var sequence = (helpPages[index].getAttribute("data-fig-help-page-sequence") || "").split(/\\s+/);
      var fromIndex = sequence.indexOf(fromId);
      var toIndex = sequence.indexOf(toId);
      if (fromIndex >= 0 && toIndex >= 0) return toIndex < fromIndex;
    }

    var from = nodeById.get(fromId);
    var to = nodeById.get(toId);
    if (!from || !to || typeof from.x !== "number" || typeof to.x !== "number") return false;
    if (typeof from.y === "number" && typeof to.y === "number" && Math.abs(to.y - from.y) > (from.height || 0) / 2) {
      return to.y < from.y;
    }
    return to.x < from.x;
  }

  // 頁面裡標了 _HELP_CONTENT 的內容區。輪播初始化後它會換成 swiper，這時取 swiper
  function findHelpContent(page) {
    var content = page.querySelector(HELP_CONTENT_SELECTOR);
    return content ? content.closest(".figma-swiper") || content : null;
  }

  function setupPageLayer(host, element, width, height) {
    var layer = document.createElement("div");
    setupChangeLayer(layer);
    element.style.position = "relative";
    element.style.left = "auto";
    element.style.top = "auto";
    element.style.right = "auto";
    element.style.bottom = "auto";
    element.style.margin = "0";
    element.style.flex = "none";
    element.style.width = width + "px";
    element.style.height = height + "px";
    layer.appendChild(element);
    host.appendChild(layer);
    return layer;
  }

  // 換頁：兩頁都標了 _HELP_CONTENT 就只滑內容區，頁籤、外框、頁碼直接換成新頁的；沒標就整頁滑。
  // 新舊兩塊放進新位置上的裁切框裡左右推移（與 swiper 同方向），結束後各自放回原處。
  function transitionPages(fromPage, toPage, backward) {
    if (!toPage) return;
    finishPageTransition();

    var fromContent = fromPage && fromPage.isConnected && !fromPage.hidden ? findHelpContent(fromPage) : null;
    var contentOnly = Boolean(fromContent && toPage.querySelector(HELP_CONTENT_SELECTOR));
    var fromElement = contentOnly ? fromContent : fromPage;
    var fromWidth = fromElement && fromElement.isConnected && !fromPage.hidden ? fromElement.offsetWidth : 0;
    var fromHeight = fromWidth ? fromElement.offsetHeight : 0;
    if (!fromWidth || !fromHeight) {
      if (fromPage) setPageVisible(fromPage, false);
      setPageVisible(toPage, true);
      return;
    }

    var host = document.createElement("div");
    host.setAttribute("data-fig-page-transition", "");
    host.style.cssText = "display:none;box-sizing:border-box;flex:none;overflow:hidden;padding:0;border:0;pointer-events:none;";
    host.inert = true;

    var state = {
      host: host,
      marker: document.createComment(""),
      fromPage: fromPage,
      fromElement: fromElement,
      fromCssText: fromElement.style.cssText,
      toElement: null,
      toCssText: "",
      timer: 0
    };
    document.__figmaPageTransition = state;

    // 舊的那塊先移出版面，新頁才會排在最後的位置上
    fromElement.parentNode.insertBefore(state.marker, fromElement);
    var fromLayer = setupPageLayer(host, fromElement, fromWidth, fromHeight);
    if (contentOnly) setPageVisible(fromPage, false);
    setPageVisible(toPage, true);

    // 新頁的輪播先初始化好再開始滑，免得滑到一半內容區被換成 swiper
    if (window.Swiper) {
      var carouselRoots = Array.prototype.slice.call(toPage.querySelectorAll("[data-fig-carousel-root]"));
      if (toPage.hasAttribute("data-fig-carousel-root")) carouselRoots.unshift(toPage);
      initFigmaSwiperRoots(carouselRoots, window.Swiper);
    }

    var toElement = contentOnly ? findHelpContent(toPage) : toPage;
    var width = toElement ? toElement.offsetWidth : 0;
    var height = width ? toElement.offsetHeight : 0;
    if (!width || !height) {
      finishPageTransition();
      return;
    }

    // 裁切框頂替新的那塊在版面上的位置與大小，換頁期間版面不會跳
    var computed = window.getComputedStyle(toElement);
    host.style.position = computed.position === "static" ? "relative" : computed.position;
    ["top", "right", "bottom", "left", "marginTop", "marginRight", "marginBottom", "marginLeft", "zIndex", "alignSelf"].forEach(function (property) {
      host.style[property] = computed[property];
    });
    host.style.width = width + "px";
    host.style.height = height + "px";

    state.toElement = toElement;
    state.toCssText = toElement.style.cssText;
    toElement.parentNode.insertBefore(host, toElement);
    var toLayer = setupPageLayer(host, toElement, width, height);
    host.style.display = "block";

    fromLayer.style.transform = "translate3d(0, 0, 0)";
    toLayer.style.transform = "translate3d(" + (backward ? "-100%" : "100%") + ", 0, 0)";
    // 先讓起始位置生效，接下來的位移才會有動畫
    host.getBoundingClientRect();
    var transitionValue = "transform " + PAGE_TRANSITION_DURATION + "ms " + PAGE_TRANSITION_EASING;
    fromLayer.style.transition = transitionValue;
    toLayer.style.transition = transitionValue;
    fromLayer.style.transform = "translate3d(" + (backward ? "100%" : "-100%") + ", 0, 0)";
    toLayer.style.transform = "translate3d(0, 0, 0)";

    state.timer = window.setTimeout(finishPageTransition, PAGE_TRANSITION_DURATION);
  }

  function showPage(pageId, source) {
    refreshPages();
    var resolvedPageId = pageById.has(pageId) ? pageId : nodePageById.get(pageId);
    var nextPage = resolvedPageId ? pageById.get(resolvedPageId) : null;
    if (!nextPage) {
      var templatePage = getTemplateRoot(pageId);
      if (templatePage) {
        templatePage.setAttribute("data-fig-page", pageId);
        templatePage.hidden = true;
        document.body.appendChild(templatePage);
        refreshPages();
        resolvedPageId = templatePage.getAttribute("data-fig-page") || pageId;
        nextPage = pageById.get(resolvedPageId);
        bindAllReactions();
        window.setTimeout(initFigmaSwiperCarousels, 0);
      }
    }
    if (!nextPage) {
      var destination = findByData("data-fig-id", pageId);
      if (destination && typeof destination.scrollIntoView === "function") {
        destination.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
      } else {
        console.warn("[Figma interactions] Destination was not exported or cannot be found:", pageId);
      }
      return;
    }

    var previousPage = currentPageId ? pageById.get(currentPageId) : null;
    if (previousPage === nextPage) return;

    var backward = isBackwardPage(currentPageId, resolvedPageId, source);
    currentPageId = resolvedPageId;
    getPages().forEach(function (page) {
      if (page !== previousPage && page !== nextPage) {
        setPageVisible(page, false);
      }
    });
    // 點頁籤（_HELP_TABS 裡的圖層）換頁不滑動，直接切換
    if (source && typeof source.closest === "function" && source.closest(HELP_TABS_SELECTOR)) {
      finishPageTransition();
      setPageVisible(previousPage, false);
      setPageVisible(nextPage, true);
    } else {
      transitionPages(previousPage, nextPage, backward);
    }
    syncNavigateHelpPages();
  }

  function changeTo(destinationId) {
    var target = findChangeTarget(this && this.sourceId);
    var existingDestination = findByData("data-fig-id", destinationId);
    var destination = getChangeDestination(destinationId, target);
    if (!destination) {
      console.warn("[Figma interactions] CHANGE_TO destination was not exported or cannot be found:", destinationId);
      return;
    }

    if (!existingDestination || existingDestination === target) {
      if (target && target.__figmaChangeToAnimating) {
        return;
      }
      if (target) {
        animateChangeTo(target, destination, destinationId, this && this.sourceId);
      }
      return;
    }

    if (!destination.parentElement) return;

    Array.prototype.slice.call(destination.parentElement.children).forEach(function (sibling) {
      if (sibling.hasAttribute("data-fig-id")) {
        sibling.hidden = true;
      }
    });
    destination.hidden = false;
  }

  function commitChangeTo(target, destination, destinationId) {
    rememberCurrentTemplate(target);
    target.innerHTML = destination.innerHTML;
    target.setAttribute("data-fig-current-variant-id", destinationId);
    bindAllReactions();
    syncHelpNavControls();
  }

  function rememberCurrentTemplate(target) {
    var currentVariantId = target.getAttribute("data-fig-current-variant-id") || target.getAttribute("data-fig-id");
    if (target.querySelector && target.querySelector(".figma-swiper")) {
      return;
    }
    if (currentVariantId && !runtimeTemplateById.has(currentVariantId)) {
      runtimeTemplateById.set(currentVariantId, target.innerHTML);
    }
  }

  function setupChangeLayer(layer) {
    layer.style.position = "absolute";
    layer.style.left = "0";
    layer.style.top = "0";
    layer.style.width = "100%";
    layer.style.height = "100%";
    layer.style.pointerEvents = "none";
    layer.style.willChange = "transform";
  }

  function parsePixelValue(value) {
    var parsed = Number(String(value || "").replace("px", ""));
    return isFinite(parsed) ? parsed : 0;
  }

  function elementMetric(element, property) {
    var inlineValue = parsePixelValue(element && element.style && element.style[property]);
    if (inlineValue) return inlineValue;
    var rect = element && typeof element.getBoundingClientRect === "function" ? element.getBoundingClientRect() : null;
    return rect ? rect[property] || 0 : 0;
  }

  function isControlLikeLayer(element) {
    var name = [
      element.getAttribute("data-layer") || "",
      element.getAttribute("class") || "",
      element.getAttribute("data-fig-id") || ""
    ].join(" ").toLowerCase();

    return (
      name.indexOf("page") >= 0 ||
      name.indexOf("pagination") >= 0 ||
      name.indexOf("btn") >= 0 ||
      name.indexOf("button") >= 0 ||
      name.indexOf("arrow") >= 0 ||
      name.indexOf("left") >= 0 ||
      name.indexOf("right") >= 0
    );
  }

  function isArrowControlLayer(element) {
    var name = [
      element.getAttribute("data-layer") || "",
      element.getAttribute("class") || "",
      element.getAttribute("data-fig-id") || ""
    ].join(" ").toLowerCase();

    return (
      name.indexOf("btn") >= 0 ||
      name.indexOf("button") >= 0 ||
      name.indexOf("arrow") >= 0 ||
      name.indexOf("left") >= 0 ||
      name.indexOf("right") >= 0 ||
      name.indexOf("prev") >= 0 ||
      name.indexOf("next") >= 0
    );
  }

  function isCarouselPrevControl(control) {
    var dataLayer = control.getAttribute("data-layer") || "";
    return (
      control.hasAttribute("data-fig-carousel-prev") ||
      dataLayer === "_HELP_NAV_PREV" ||
      String(control.className || "").indexOf("BtnLeft") >= 0
    );
  }

  function isCarouselNextControl(control) {
    var dataLayer = control.getAttribute("data-layer") || "";
    return (
      control.hasAttribute("data-fig-carousel-next") ||
      dataLayer === "_HELP_NAV_NEXT" ||
      String(control.className || "").indexOf("BtnRight") >= 0
    );
  }

  function getCarouselControls(root) {
    return Array.prototype.slice.call(
      root.querySelectorAll(
        '[data-fig-carousel-next], [data-fig-carousel-prev], [data-layer="_HELP_NAV_NEXT"], [data-layer="_HELP_NAV_PREV"], .BtnRight, .BtnLeft'
      )
    );
  }

  function layerIdentity(element) {
    return (
      element.getAttribute("data-layer") ||
      element.getAttribute("class") ||
      element.getAttribute("data-fig-id") ||
      ""
    );
  }

  function isViewportCandidate(element, targetWidth, targetHeight) {
    if (!element || isControlLikeLayer(element)) return false;
    var width = elementMetric(element, "width");
    var height = elementMetric(element, "height");
    var left = parsePixelValue(element.style && element.style.left);
    var top = parsePixelValue(element.style && element.style.top);
    var minWidth = targetWidth ? targetWidth * 0.45 : 1;
    var minHeight = targetHeight ? targetHeight * 0.45 : 1;

    return width >= minWidth && height >= minHeight && Math.abs(left) <= Math.max(12, targetWidth * 0.08) && Math.abs(top) <= Math.max(12, targetHeight * 0.08);
  }

  function findChangeViewportPair(target, destination) {
    var targetWidth = target.getBoundingClientRect().width || parsePixelValue(target.style.width);
    var targetHeight = target.getBoundingClientRect().height || parsePixelValue(target.style.height);
    var targetChildren = Array.prototype.slice.call(target.children || []);
    var destinationChildren = Array.prototype.slice.call(destination.children || []);
    var candidates = targetChildren
      .filter(function (child) {
        return isViewportCandidate(child, targetWidth, targetHeight);
      })
      .sort(function (a, b) {
        return elementMetric(b, "width") * elementMetric(b, "height") - elementMetric(a, "width") * elementMetric(a, "height");
      });

    for (var index = 0; index < candidates.length; index += 1) {
      var sourceChild = candidates[index];
      var sourceIdentity = layerIdentity(sourceChild);
      var destinationChild =
        destinationChildren.find(function (child) {
          return layerIdentity(child) === sourceIdentity && isViewportCandidate(child, targetWidth, targetHeight);
        }) ||
        destinationChildren.find(function (child) {
          return isViewportCandidate(child, targetWidth, targetHeight);
        });

      if (destinationChild) {
        return {
          source: sourceChild,
          destination: destinationChild
        };
      }
    }

    return null;
  }

  function inferChangeDirection(target, sourceId) {
    var sourceNode = nodeById.get(sourceId);
    var sourceName = ((sourceNode && sourceNode.name) || "").toLowerCase();
    if (sourceName.indexOf("left") >= 0 || sourceName.indexOf("prev") >= 0 || sourceName.indexOf("back") >= 0) {
      return "backward";
    }
    if (sourceName.indexOf("right") >= 0 || sourceName.indexOf("next") >= 0) {
      return "forward";
    }

    if (sourceNode && typeof sourceNode.x === "number" && typeof sourceNode.width === "number") {
      var targetWidth = target.getBoundingClientRect().width || Number(target.style.width.replace("px", "")) || 0;
      if (targetWidth > 0 && sourceNode.x + sourceNode.width / 2 < targetWidth / 2) {
        return "backward";
      }
    }

    return "forward";
  }

  function animateChangeTo(target, destination, destinationId, sourceId) {
    var duration = PAGE_TRANSITION_DURATION;

    if (target.__figmaChangeToAnimating) {
      return;
    }

    rememberCurrentTemplate(target);
    target.__figmaChangeToAnimating = true;

    var direction = inferChangeDirection(target, sourceId);
    var enterOffset = direction === "backward" ? "-100%" : "100%";
    var exitOffset = direction === "backward" ? "100%" : "-100%";
    var easing = PAGE_TRANSITION_EASING;
    var originalPosition = window.getComputedStyle(target).position;

    if (originalPosition === "static") {
      target.style.position = "relative";
    }

    var viewportPair = findChangeViewportPair(target, destination);
    if (viewportPair) {
      animateChangeViewport(target, viewportPair.source, viewportPair.destination, destination, destinationId, duration, easing, enterOffset, exitOffset);
      return;
    }

    var previousLayer = document.createElement("div");
    var nextLayer = document.createElement("div");
    setupChangeLayer(previousLayer);
    setupChangeLayer(nextLayer);

    while (target.firstChild) {
      previousLayer.appendChild(target.firstChild);
    }

    nextLayer.innerHTML = destination.innerHTML;
    nextLayer.style.transform = "translate3d(" + enterOffset + ", 0, 0)";
    previousLayer.style.transform = "translate3d(0, 0, 0)";

    target.appendChild(previousLayer);
    target.appendChild(nextLayer);

    var transitionValue = "transform " + duration + "ms " + easing;
    previousLayer.style.transition = transitionValue;
    nextLayer.style.transition = transitionValue;

    window.requestAnimationFrame(function () {
      previousLayer.style.transform = "translate3d(" + exitOffset + ", 0, 0)";
      nextLayer.style.transform = "translate3d(0, 0, 0)";
    });

    window.setTimeout(function () {
      target.__figmaChangeToAnimating = false;
      commitChangeTo(target, destination, destinationId);
    }, duration);
  }

  function animateChangeViewport(target, sourceViewport, destinationViewport, destination, destinationId, duration, easing, enterOffset, exitOffset) {
    var host = document.createElement("div");
    var previousLayer = document.createElement("div");
    var nextLayer = document.createElement("div");
    var referenceNode = sourceViewport.nextSibling;

    host.style.cssText = sourceViewport.style.cssText;
    host.style.overflow = "hidden";
    host.style.pointerEvents = "none";
    host.setAttribute("data-fig-change-viewport", "");

    setupChangeLayer(previousLayer);
    setupChangeLayer(nextLayer);

    previousLayer.appendChild(sourceViewport);
    nextLayer.appendChild(destinationViewport.cloneNode(true));
    nextLayer.style.transform = "translate3d(" + enterOffset + ", 0, 0)";
    previousLayer.style.transform = "translate3d(0, 0, 0)";

    host.appendChild(previousLayer);
    host.appendChild(nextLayer);
    target.insertBefore(host, referenceNode);

    var transitionValue = "transform " + duration + "ms " + easing;
    previousLayer.style.transition = transitionValue;
    nextLayer.style.transition = transitionValue;

    window.requestAnimationFrame(function () {
      previousLayer.style.transform = "translate3d(" + exitOffset + ", 0, 0)";
      nextLayer.style.transform = "translate3d(0, 0, 0)";
    });

    window.setTimeout(function () {
      target.__figmaChangeToAnimating = false;
      commitChangeTo(target, destination, destinationId);
    }, duration);
  }

  function getRuntimeTemplateRoot(templateId) {
    if (!runtimeTemplateById.has(templateId)) return null;
    var root = document.createElement("div");
    root.innerHTML = runtimeTemplateById.get(templateId);
    return root;
  }

  function getChangeDestination(destinationId, target) {
    var existing = findByData("data-fig-id", destinationId);
    if (existing && existing !== target) {
      return existing;
    }

    if (existing === target && target && target.getAttribute("data-fig-current-variant-id") === destinationId) {
      return existing;
    }

    return getRuntimeTemplateRoot(destinationId) || getTemplateRoot(destinationId) || existing;
  }

  function getPrimaryChangeAction(reaction) {
    var actions = reaction.actions || [];
    for (var index = 0; index < actions.length; index += 1) {
      if (actions[index] && actions[index].type === "NODE" && actions[index].navigation === "CHANGE_TO" && actions[index].destinationId) {
        return actions[index];
      }
    }
    return null;
  }

  function getChangeActions(reaction) {
    return (reaction.actions || []).filter(function (action) {
      return action && action.type === "NODE" && action.navigation === "CHANGE_TO" && action.destinationId;
    });
  }

  function isNodeDescendantOf(nodeId, ancestorId) {
    var current = nodeById.get(nodeId);
    while (current) {
      if (current.id === ancestorId || current.parentId === ancestorId) return true;
      current = current.parentId ? nodeById.get(current.parentId) : null;
    }
    return false;
  }

  function inferNodeDirection(node, target) {
    var name = ((node && node.name) || "").toLowerCase();
    if (name.indexOf("left") >= 0 || name.indexOf("prev") >= 0 || name.indexOf("back") >= 0) {
      return "backward";
    }
    if (name.indexOf("right") >= 0 || name.indexOf("next") >= 0) {
      return "forward";
    }

    if (node && typeof node.x === "number" && typeof node.width === "number") {
      var targetWidth = target.getBoundingClientRect().width || parsePixelValue(target.style.width) || 0;
      if (targetWidth > 0 && node.x + node.width / 2 < targetWidth / 2) {
        return "backward";
      }
    }

    return "forward";
  }

  function findDirectionalActionInRoot(rootId, direction, target) {
    for (var reactionIndex = 0; reactionIndex < (model.reactions || []).length; reactionIndex += 1) {
      var candidateReaction = model.reactions[reactionIndex];
      if (!candidateReaction.trigger || (candidateReaction.trigger.type !== "ON_CLICK" && candidateReaction.trigger.type !== "ON_PRESS")) {
        continue;
      }
      if (!isNodeDescendantOf(candidateReaction.sourceId, rootId)) {
        continue;
      }

      var candidateNode = nodeById.get(candidateReaction.sourceId);
      if (inferNodeDirection(candidateNode, target) !== direction) {
        continue;
      }

      var actions = getChangeActions(candidateReaction);
      if (actions.length > 0) {
        return actions[0];
      }
    }

    return null;
  }

  function findForwardActionForRoot(rootId, target) {
    var action = findDirectionalActionInRoot(rootId, "forward", target);
    if (action) return action;

    for (var reactionIndex = 0; reactionIndex < (model.reactions || []).length; reactionIndex += 1) {
      var candidateReaction = model.reactions[reactionIndex];
      if (
        candidateReaction.sourceId === rootId &&
        candidateReaction.trigger &&
        candidateReaction.trigger.type === "ON_DRAG"
      ) {
        return getPrimaryChangeAction(candidateReaction);
      }
    }

    return null;
  }

  function buildLinearDragChain(startRootId, target) {
    var chain = [startRootId];
    var visited = {};
    visited[startRootId] = true;
    var currentId = startRootId;

    while (currentId) {
      var action = findForwardActionForRoot(currentId, target);
      var destinationId = action && action.destinationId;
      if (!destinationId || visited[destinationId]) break;
      chain.push(destinationId);
      visited[destinationId] = true;
      currentId = destinationId;
    }

    return chain;
  }

  function findDragChainForCurrentRoot(currentRootId, target) {
    var candidates = [target.getAttribute("data-fig-id"), currentRootId].filter(Boolean);

    for (var nodeIndex = 0; nodeIndex < (model.nodes || []).length; nodeIndex += 1) {
      var node = model.nodes[nodeIndex];
      if (node && node.type === "INSTANCE") {
        candidates.push(node.id);
      }
    }

    for (var index = 0; index < candidates.length; index += 1) {
      var chain = buildLinearDragChain(candidates[index], target);
      if (chain.indexOf(currentRootId) >= 0) {
        return chain;
      }
    }

    return [currentRootId];
  }

  function ensureSwiperLoaded() {
    if (window.Swiper) return Promise.resolve(window.Swiper);
    return Promise.reject(new Error("Swiper is not loaded. Include the official Swiper bundle before initializing Figma interactions."));
  }

  function getCarouselSlideRoots(carouselId, root) {
    var slideRoots = [];
    var currentVariantId = root.getAttribute("data-fig-current-variant-id") || root.getAttribute("data-fig-id");
    var rootId = root.getAttribute("data-fig-id");
    var currentClone = root.cloneNode(true);
    currentClone.setAttribute("data-fig-id", currentVariantId || rootId || carouselId);
    slideRoots.push(currentClone);

    if (rootId && runtimeTemplateById.has(rootId)) {
      var runtimeRoot = getRuntimeTemplateRoot(rootId);
      if (runtimeRoot) {
        runtimeRoot.setAttribute("data-fig-id", rootId);
        slideRoots.push(runtimeRoot);
      }
    }

    Array.prototype.slice.call(document.querySelectorAll('template[data-fig-template]')).forEach(function (template) {
      var candidate = template.content && template.content.firstElementChild ? template.content.firstElementChild.cloneNode(true) : null;
      if (!candidate) return;
      if (candidate.getAttribute("data-fig-carousel") !== carouselId || !candidate.hasAttribute("data-fig-carousel-slide")) return;
      slideRoots.push(candidate);
    });

    if (getUniqueSlideRootCount(slideRoots) < 2) {
      getPrototypeCarouselSlideIds(root, carouselId).forEach(function (slideId) {
        if (!slideId || slideId === currentVariantId || slideId === rootId) return;
        var destination = getChangeDestination(slideId, root);
        if (destination) {
          var clone = destination.cloneNode(true);
          clone.setAttribute("data-fig-id", slideId);
          slideRoots.push(clone);
        }
      });
    }

    var byId = new Map();
    slideRoots.forEach(function (slideRoot) {
      var slideId = slideRoot.getAttribute("data-fig-id");
      if (slideId && !byId.has(slideId)) {
        byId.set(slideId, slideRoot);
      }
    });

    var sortedRoots = Array.from(byId.values()).sort(function (left, right) {
      return Number(left.getAttribute("data-fig-carousel-index") || 0) - Number(right.getAttribute("data-fig-carousel-index") || 0);
    });

    var usedIndexes = {};
    return sortedRoots.filter(function (slideRoot) {
      var index = slideRoot.getAttribute("data-fig-carousel-index");
      if (index == null || index === "") return true;
      if (usedIndexes[index]) return false;
      usedIndexes[index] = true;
      return true;
    });
  }

  function getUniqueSlideRootCount(slideRoots) {
    var byId = {};
    slideRoots.forEach(function (slideRoot) {
      var slideId = slideRoot && slideRoot.getAttribute && slideRoot.getAttribute("data-fig-id");
      if (slideId) byId[slideId] = true;
    });
    return Object.keys(byId).length;
  }

  function getPrototypeRootId(sourceId) {
    var current = nodeById.get(sourceId);
    while (current) {
      if (current.type === "INSTANCE" || current.type === "COMPONENT" || current.type === "COMPONENT_SET") {
        return current.id;
      }
      current = current.parentId ? nodeById.get(current.parentId) : null;
    }
    return sourceId;
  }

  function getPrototypeCarouselSlideIds(root, carouselId) {
    var rootId = root.getAttribute("data-fig-id");
    var activeVariantId = root.getAttribute("data-fig-current-variant-id") || rootId;
    var chain = findDragChainForCurrentRoot(activeVariantId || carouselId || rootId, root);
    var seeds = [carouselId, rootId, activeVariantId].filter(Boolean);
    var ordered = [];
    var seen = {};

    function add(slideId) {
      if (!slideId || seen[slideId]) return;
      seen[slideId] = true;
      ordered.push(slideId);
    }

    chain.forEach(add);
    seeds.forEach(add);

    for (var scan = 0; scan < ordered.length; scan += 1) {
      var currentId = ordered[scan];
      (model.reactions || []).forEach(function (reaction) {
        var sourceRootId = getPrototypeRootId(reaction.sourceId);
        getChangeActions(reaction).forEach(function (action) {
          if (sourceRootId === currentId) add(action.destinationId);
          if (action.destinationId === currentId) add(sourceRootId);
        });
      });
    }

    return ordered;
  }

  function findCarouselViewport(root) {
    var marked = root.querySelector("[data-fig-carousel-viewport]");
    if (marked) return marked;

    var rootId = root.getAttribute("data-fig-id") || root.getAttribute("data-fig-current-variant-id");
    if (!rootId) return null;

    var candidates = [];
    for (var index = 0; index < (model.nodes || []).length; index += 1) {
      var node = model.nodes[index];
      if (!node || node.parentId !== rootId) continue;
      var area = (node.width || 0) * (node.height || 0);
      if (area <= 0) continue;
      candidates.push({ node: node, area: area });
    }

    candidates.sort(function (left, right) {
      return right.area - left.area;
    });

    for (var candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
      var candidate = candidates[candidateIndex].node;
      var element = findByDataWithin(root, "data-fig-id", candidate.id);
      if (element && !isArrowControlLayer(element)) {
        element.setAttribute("data-fig-carousel-viewport", "");
        return element;
      }
    }

    return null;
  }

  // _HELP_SLIDE_INFO 要是輪播那一張（variant）的直接子圖層，跟內容區同一層
  function getSlideInfoLayers(slideRoot) {
    return Array.prototype.slice.call(slideRoot.children || []).filter(function (child) {
      return child.getAttribute("data-layer") === HELP_SLIDE_INFO_LAYER;
    });
  }

  function normalizeSwiperViewport(viewport, width, height) {
    var clone = viewport.cloneNode(false);
    clone.style.left = "0";
    clone.style.top = "0";
    clone.style.right = "";
    clone.style.bottom = "";
    clone.style.position = "relative";
    if (!clone.style.width) clone.style.width = width ? width + "px" : "100%";
    if (!clone.style.height && height) clone.style.height = height + "px";
    clone.style.maxWidth = "none";
    clone.style.minWidth = "0";
    clone.innerHTML = "";

    var viewportRect = viewport.getBoundingClientRect();
    var viewportWidth = width || viewportRect.width || parsePixelValue(viewport.style.width) || 0;
    var viewportHeight = height || viewportRect.height || parsePixelValue(viewport.style.height) || 0;
    var appended = false;

    Array.prototype.slice.call(viewport.children || []).forEach(function (child) {
      var childRect = child.getBoundingClientRect();
      var left = childRect.left - viewportRect.left;
      var top = childRect.top - viewportRect.top;
      var childWidth = childRect.width || parsePixelValue(child.style.width) || viewportWidth;
      var childHeight = childRect.height || parsePixelValue(child.style.height) || viewportHeight;
      var right = left + childWidth;
      var bottom = top + childHeight;
      var visible = right > 0 && bottom > 0 && left < viewportWidth && top < viewportHeight;

      if (!visible) return;

      var childClone = child.cloneNode(true);
      if (!childClone.style.left) childClone.style.left = left + "px";
      if (!childClone.style.top) childClone.style.top = top + "px";
      clone.appendChild(childClone);
      appended = true;
    });

    if (!appended) {
      Array.prototype.slice.call(viewport.childNodes || []).forEach(function (child) {
        clone.appendChild(child.cloneNode(true));
      });
    }

    return clone;
  }

  var HELP_PAGE_SELECTOR = '[data-layer="_HELP_PAGINATION"]';

  function padHelpPageNumber(value) {
    return value < 10 ? "0" + value : String(value);
  }

  function getHelpPageState(swiper) {
    var total = swiper && swiper.slides ? swiper.slides.length : 0;
    var current = total ? Math.min(Math.max(swiper.activeIndex || 0, 0), total - 1) + 1 : 0;
    return createHelpPageState(current, total);
  }

  function createHelpPageState(current, total) {
    return {
      current: current,
      total: total,
      currentText: padHelpPageNumber(current),
      totalText: padHelpPageNumber(total)
    };
  }

  // Figma 原稿的分頁（例如 01 / 14）：純數字的文字圖層，第一個是目前頁、最後一個是總頁數。
  // 只在第一次標記；宿主替換掉 _HELP_PAGINATION 的內容後標記跟著消失，runtime 就不再改寫。
  function markHelpPageNumbers(element) {
    if (element.__figmaHelpPageMarked) return;
    element.__figmaHelpPageMarked = true;
    var numbers = Array.prototype.slice.call(element.querySelectorAll("*")).filter(function (node) {
      return node.children.length === 0 && /^\\d+$/.test((node.textContent || "").trim());
    });
    if (numbers.length < 2) {
      // 頁碼是圖片（沒有數字文字可改寫）：換成系統字，字效與顏色由 .fig-help-pager 的 --pager-* 決定
      var pager = document.createElement("span");
      pager.className = "fig-help-pager";
      pager.innerHTML = '<span class="fig-help-pager__num" data-help-page-role="current"></span>' +
        '<span class="fig-help-pager__num fig-help-pager__slash" data-text="/">/</span>' +
        '<span class="fig-help-pager__num" data-help-page-role="total"></span>';
      element.innerHTML = "";
      element.appendChild(pager);
      return;
    }
    numbers[0].setAttribute("data-help-page-role", "current");
    numbers[numbers.length - 1].setAttribute("data-help-page-role", "total");
  }

  function writeHelpPageNumbers(element, state) {
    Array.prototype.slice.call(element.querySelectorAll("[data-help-page-role]")).forEach(function (node) {
      var role = node.getAttribute("data-help-page-role");
      var text = role === "total" ? state.totalText : state.currentText;
      node.textContent = text;
      // 系統字的字面那層（::after）讀 data-text
      if (node.className === "fig-help-pager__num") {
        node.setAttribute("data-text", text);
      }
    });
  }

  function applyHelpPageState(element, state, changed) {
    element.setAttribute("data-help-page-current", String(state.current));
    element.setAttribute("data-help-page-total", String(state.total));
    markHelpPageNumbers(element);
    writeHelpPageNumbers(element, state);
    if (changed) {
      element.dispatchEvent(new CustomEvent("figma:help-page", { bubbles: true, detail: state }));
    }
  }

  function syncHelpPage(root, swiper, force) {
    var state = getHelpPageState(swiper);
    var previous = root.__figmaHelpPage;
    var changed = !previous || previous.current !== state.current || previous.total !== state.total;
    root.__figmaHelpPage = state;

    Array.prototype.slice.call(root.querySelectorAll(HELP_PAGE_SELECTOR)).forEach(function (element) {
      applyHelpPageState(element, state, changed || force);
    });

    return state;
  }

  // 用 Navigate 在多個 frame 間翻頁的說明頁：匯出時把頁序（frame id）寫在 data-fig-help-page-sequence，
  // 頁碼取目前所在 frame 在頁序中的位置。宿主刪掉的頁（template 不在了）不計入總頁數。
  var NAVIGATE_HELP_PAGE_SELECTOR = HELP_PAGE_SELECTOR + "[data-fig-help-page-sequence]";

  function hasExportedPage(pageId) {
    return pageById.has(pageId) || Boolean(document.querySelector('template[data-fig-template="' + CSS.escape(pageId) + '"]'));
  }

  function getNavigateHelpPageState(element) {
    var page = element.closest("[data-fig-page]");
    var pageId = page ? page.getAttribute("data-fig-page") : null;
    if (!pageId) return null;
    var pages = (element.getAttribute("data-fig-help-page-sequence") || "").split(/\\s+/).filter(function (id) {
      return id && (id === pageId || hasExportedPage(id));
    });
    var index = pages.indexOf(pageId);
    return index < 0 ? null : createHelpPageState(index + 1, pages.length);
  }

  function syncNavigateHelpPages(force) {
    refreshPages();
    Array.prototype.slice.call(document.querySelectorAll(NAVIGATE_HELP_PAGE_SELECTOR)).forEach(function (element) {
      if (element.closest("[data-fig-swiper-ready]")) return;
      var state = getNavigateHelpPageState(element);
      if (!state) return;
      var previous = element.__figmaHelpPage;
      var changed = !previous || previous.current !== state.current || previous.total !== state.total;
      element.__figmaHelpPage = state;
      applyHelpPageState(element, state, changed || force);
    });
    syncHelpNavControls();
  }

  // 輪播只剩一張（其他張被宿主刪掉）不會建立 swiper：頁序寫成自己這一頁，頁碼顯示 01 / 01
  function markSinglePageCarousel(root) {
    var page = root.closest("[data-fig-page]");
    var pageId = page ? page.getAttribute("data-fig-page") : null;
    if (!pageId) return;
    Array.prototype.slice.call(root.querySelectorAll(HELP_PAGE_SELECTOR)).forEach(function (element) {
      element.setAttribute("data-fig-help-page-sequence", pageId);
    });
    syncNavigateHelpPages();
  }

  // 優先取目前顯示中那一頁的 swiper（各分頁各有自己的輪播與頁數）
  function getHelpPageSwiperRoot() {
    var roots = Array.prototype.slice.call(document.querySelectorAll("[data-fig-swiper-ready]")).filter(function (root) {
      return root.__figmaSwiper && root.querySelector(HELP_PAGE_SELECTOR);
    });
    var currentPage = currentPageId ? pageById.get(currentPageId) : null;
    return roots.find(function (root) {
      return currentPage && currentPage.contains(root);
    }) || roots[0] || null;
  }

  // 目前顯示中那一頁的 Navigate 串頁 _HELP_PAGINATION（有的話優先於 swiper）
  function getCurrentNavigateHelpPage() {
    var currentPage = currentPageId ? pageById.get(currentPageId) : null;
    if (!currentPage) return null;
    var elements = Array.prototype.slice.call(currentPage.querySelectorAll(NAVIGATE_HELP_PAGE_SELECTOR));
    if (currentPage.matches(NAVIGATE_HELP_PAGE_SELECTOR)) elements.unshift(currentPage);
    return elements.find(function (element) {
      return !element.closest("[data-fig-swiper-ready]");
    }) || null;
  }

  window.figmaHelpPage = {
    get: function () {
      var navigateHelpPage = getCurrentNavigateHelpPage();
      if (navigateHelpPage) return getNavigateHelpPageState(navigateHelpPage);
      var root = getHelpPageSwiperRoot();
      return root ? getHelpPageState(root.__figmaSwiper) : null;
    },
    refresh: function () {
      syncNavigateHelpPages(true);
      var navigateHelpPage = getCurrentNavigateHelpPage();
      if (navigateHelpPage) return getNavigateHelpPageState(navigateHelpPage);
      var root = getHelpPageSwiperRoot();
      if (!root) return null;
      root.__figmaSwiper.update();
      return syncHelpPage(root, root.__figmaSwiper, true);
    }
  };

  // swiper-slide 的 data-layer 取 Figma 原稿名稱，供宿主依名稱挑選 / 刪除頁面。
  // variant 名稱（Property 1=a8）只取值（a8）；多個屬性以 ", " 串接。
  function getSlideLayerName(slideRootId, slideRoot) {
    var node = nodeById.get(slideRootId);
    // instance（例如畫面上的第一頁）改用主元件名稱，與其他頁的 variant 名稱一致
    var component = node && node.type === "INSTANCE" && node.componentId ? nodeById.get(node.componentId) : null;
    var name = ((component && component.name) || (node && node.name) || slideRoot.getAttribute("data-layer") || "").trim();
    var parts = name.split(",").map(function (part) {
      return part.trim();
    });
    var isVariant = parts.every(function (part) {
      return /^[^=]+=.+$/.test(part);
    });
    if (!name || !isVariant) return name;
    return parts.map(function (part) {
      return part.slice(part.indexOf("=") + 1).trim();
    }).join(", ");
  }

  function initFigmaSwiperCarousel(root, SwiperConstructor) {
    if (!root) {
      return;
    }
    if (root.__figmaSwiperInitialized) return;
    if (root.__figmaChangeToAnimating) {
      return;
    }

    var carouselId = root.getAttribute("data-fig-carousel");
    var activeVariantId = root.getAttribute("data-fig-current-variant-id") || root.getAttribute("data-fig-id");
    var activeViewport = findCarouselViewport(root);
    if (!carouselId) {
      return;
    }
    if (!activeViewport) {
      return;
    }

    var slideRoots = getCarouselSlideRoots(carouselId, root);
    if (slideRoots.length < 2) {
      markSinglePageCarousel(root);
      return;
    }

    var activeIndex = slideRoots.findIndex(function (slideRoot) {
      return slideRoot.getAttribute("data-fig-id") === activeVariantId;
    });
    if (activeIndex < 0) activeIndex = 0;

    rememberCurrentTemplate(root);

    var viewportRect = activeViewport.getBoundingClientRect();
    var viewportWidth =
      viewportRect.width ||
      parsePixelValue(activeViewport.style.width) ||
      activeViewport.offsetWidth ||
      parsePixelValue(root.style.width) ||
      root.getBoundingClientRect().width;
    var viewportHeight =
      viewportRect.height ||
      parsePixelValue(activeViewport.style.height) ||
      activeViewport.offsetHeight ||
      parsePixelValue(root.style.height) ||
      root.getBoundingClientRect().height;

    var swiperEl = document.createElement("div");
    var wrapper = document.createElement("div");
    swiperEl.className = "swiper figma-swiper";
    wrapper.className = "swiper-wrapper";
    swiperEl.style.cssText = activeViewport.style.cssText;
    swiperEl.style.display = "block";
    swiperEl.style.height = "auto";
    swiperEl.style.overflow = "hidden";
    swiperEl.style.position = swiperEl.style.position || "relative";
    wrapper.style.boxSizing = "content-box";
    wrapper.style.display = "flex";
    wrapper.style.height = "auto";
    wrapper.style.position = "relative";
    wrapper.style.transitionProperty = "transform";
    wrapper.style.width = "100%";
    swiperEl.setAttribute("data-fig-swiper", carouselId);

    var slideRootById = {};
    slideRoots.forEach(function (slideRoot) {
      var viewport = findCarouselViewport(slideRoot);
      if (!viewport) return;
      var slideRootId = slideRoot.getAttribute("data-fig-id") || "";
      if (slideRootId) {
        slideRootById[slideRootId] = slideRoot;
      }
      var slide = document.createElement("div");
      slide.className = "swiper-slide";
      slide.setAttribute("data-fig-swiper-slide-id", slideRootId);
      var slideLayerName = getSlideLayerName(slideRootId, slideRoot);
      if (slideLayerName) {
        slide.setAttribute("data-layer", slideLayerName);
      }
      slide.style.display = "block";
      slide.style.overflow = "hidden";
      slide.style.position = "relative";
      slide.style.width = "100%";
      slide.style.height = "auto";
      slide.style.flexShrink = "0";
      slide.style.minWidth = "0";
      slide.style.minHeight = "0";
      slide.appendChild(normalizeSwiperViewport(viewport, viewportWidth, viewportHeight));
      wrapper.appendChild(slide);
    });

    if (wrapper.children.length < 2) {
      return;
    }

    activeViewport.replaceWith(swiperEl);
    swiperEl.appendChild(wrapper);
    root.__figmaSwiperInitialized = true;

    // 把每一張的 _HELP_SLIDE_INFO 都放進輪播根節點、疊在各自原本的位置，之後只顯示目前那一張的。
    // 每一份都是真的在 DOM 裡的節點（不是換字），宿主要改裡面的內容時可以一份一份改
    var slideInfos = [];
    slideRoots.forEach(function (slideRoot) {
      var slideRootId = slideRoot.getAttribute("data-fig-id") || "";
      var isCurrentSlide = slideRootId === activeVariantId;
      getSlideInfoLayers(isCurrentSlide ? root : slideRoot).forEach(function (element) {
        if (!isCurrentSlide) root.appendChild(element);
        slideInfos.push({ element: element, slideId: slideRootId, display: element.style.display });
      });
    });

    var swiperOptions = {
      autoHeight: true,
      grabCursor: true,
      initialSlide: activeIndex,
      resistanceRatio: 0,
      slidesPerView: "auto",
      speed: PAGE_TRANSITION_DURATION,
      threshold: 8
    };

    var swiper = new SwiperConstructor(swiperEl, swiperOptions);

    root.__figmaSwiper = swiper;
    root.setAttribute("data-fig-swiper-ready", "");

    function getActiveSwiperSlideRoot() {
      var activeSlide =
        swiper.slides && swiper.slides[swiper.activeIndex]
          ? swiper.slides[swiper.activeIndex]
          : swiperEl.querySelector(".swiper-slide-active");
      var activeSlideId = activeSlide && activeSlide.getAttribute ? activeSlide.getAttribute("data-fig-swiper-slide-id") : "";
      return slideRootById[activeSlideId] || slideRoots[swiper.activeIndex] || null;
    }

    function syncSwiperCarouselState() {
      var activeSlideRoot = getActiveSwiperSlideRoot();
      if (activeSlideRoot) {
        root.setAttribute("data-fig-current-variant-id", activeSlideRoot.getAttribute("data-fig-id") || "");
        if (activeSlideRoot.hasAttribute("data-fig-carousel")) {
          root.setAttribute("data-fig-carousel", activeSlideRoot.getAttribute("data-fig-carousel") || "");
        }
        if (activeSlideRoot.hasAttribute("data-fig-carousel-index")) {
          root.setAttribute("data-fig-carousel-index", activeSlideRoot.getAttribute("data-fig-carousel-index") || "0");
        }

        // 認的是「目前那一張」而不是第幾頁，宿主刪掉其中幾張也不會對錯
        var activeSlideId = activeSlideRoot.getAttribute("data-fig-id") || "";
        slideInfos.forEach(function (info) {
          info.element.style.display = info.slideId === activeSlideId ? info.display : "none";
        });

        var sourcePagination = activeSlideRoot.querySelector("[data-fig-carousel-pagination]");
        var targetPagination = root.querySelector("[data-fig-carousel-pagination]");
        // _HELP_PAGINATION 的內容由宿主替換，不能用 Figma 原稿覆蓋回去
        if (sourcePagination && targetPagination && !targetPagination.matches(HELP_PAGE_SELECTOR)) {
          targetPagination.innerHTML = sourcePagination.innerHTML;
          targetPagination.setAttribute("data-fig-id", sourcePagination.getAttribute("data-fig-id") || "");
          targetPagination.setAttribute("data-fig-carousel", sourcePagination.getAttribute("data-fig-carousel") || "");
          targetPagination.className = sourcePagination.className;
          targetPagination.style.cssText = sourcePagination.style.cssText;
        }
      }

      getCarouselControls(root).forEach(function (control) {
        var isPrev = isCarouselPrevControl(control);
        var isNext = isCarouselNextControl(control);
        if (!isPrev && !isNext) return;
        var disabled = isPrev ? swiper.isBeginning : swiper.isEnd;
        control.style.opacity = disabled ? "0.3" : "1";
        control.style.pointerEvents = disabled ? "none" : "auto";
        control.style.cursor = disabled ? "default" : "pointer";
      });

      syncHelpPage(root, swiper);
    }

    getCarouselControls(root).forEach(function (control) {
      control.addEventListener("click", function (event) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (isCarouselPrevControl(control)) {
          swiper.slidePrev();
        } else {
          swiper.slideNext();
        }
      }, true);
    });

    swiper.on("slideChangeTransitionStart", function () {
      root.__figmaChangeToAnimating = true;
    });

    swiper.on("slideChange", function () {
      syncSwiperCarouselState();
    });

    // 宿主增刪頁面（removeSlide / appendSlide / update）後重算總頁數
    swiper.on("slidesUpdated slidesLengthChange", function () {
      syncSwiperCarouselState();
    });

    swiper.on("slideChangeTransitionEnd", function () {
      root.__figmaChangeToAnimating = false;
      syncSwiperCarouselState();
    });

    syncSwiperCarouselState();
  }

  function initFigmaSwiperRoots(carouselRoots, SwiperConstructor) {
    carouselRoots.forEach(function (root) {
      try {
        initFigmaSwiperCarousel(root, SwiperConstructor);
      } catch (error) {
        console.warn("[Figma interactions] Swiper carousel failed to initialize:", error);
      }
    });
  }

  function initFigmaSwiperCarousels() {
    var carouselRoots = Array.prototype.slice.call(document.querySelectorAll("[data-fig-carousel-root]"));
    if (carouselRoots.length === 0) return;

    ensureSwiperLoaded()
      .then(function (SwiperConstructor) {
        initFigmaSwiperRoots(carouselRoots, SwiperConstructor);
      })
      .catch(function (error) {
        console.warn("[Figma interactions] Swiper failed to load. Carousel click interactions remain available, but Swiper drag is disabled.");
      });
  }

  function findChangeTarget(sourceId) {
    var sourceNode = nodeById.get(sourceId);
    var current = sourceNode && sourceNode.parentId ? nodeById.get(sourceNode.parentId) : sourceNode;
    var sourceElement = findByData("data-fig-id", sourceId);

    while (current) {
      if (current.type === "INSTANCE" || current.type === "COMPONENT" || current.type === "COMPONENT_SET") {
        var element = findByData("data-fig-id", current.id);
        if (element) return element;
        if (sourceElement && typeof sourceElement.closest === "function") {
          var renderedVariant = sourceElement.closest('[data-fig-current-variant-id="' + CSS.escape(current.id) + '"]');
          if (renderedVariant) return renderedVariant;
        }
      }
      current = current.parentId ? nodeById.get(current.parentId) : null;
    }

    return findSourceElement(sourceId);
  }

  function findSourceElement(sourceId) {
    return findByData("data-fig-id", sourceId) || findByData("data-fig-current-variant-id", sourceId);
  }

  function isReactionActiveForSource(reaction, source) {
    var activeVariantId = source && source.getAttribute && source.getAttribute("data-fig-current-variant-id");
    var sourceId = source && source.getAttribute && source.getAttribute("data-fig-id");

    if (activeVariantId && sourceId === reaction.sourceId && activeVariantId !== reaction.sourceId) {
      return false;
    }

    return true;
  }

  function runAction(action, reaction) {
    if (!action || !action.type) return;

    if (action.type === "NODE" && action.destinationId) {
      if (action.navigation === "CHANGE_TO") {
        changeTo.call(reaction, action.destinationId);
      } else {
        showPage(action.destinationId, findSourceElement(reaction && reaction.sourceId));
      }
    }
  }

  function runActions(actions, reaction) {
    actions.forEach(function (action) {
      runAction(action, reaction);
    });
  }

  function eventNameForTrigger(trigger) {
    return trigger && trigger.type ? triggerEvents[trigger.type] || null : null;
  }

  function bindReaction(reaction) {
    if (!reaction.trigger) return;

    if (reaction.trigger.type === "ON_DRAG") {
      return;
    }

    var eventName = eventNameForTrigger(reaction.trigger);
    var source = findSourceElement(reaction.sourceId);
    if (!eventName) return;
    if (!source) {
      return;
    }

    source.__figmaInteractionBindings = source.__figmaInteractionBindings || {};
    var bindingKey = reaction.sourceId + ":" + eventName;
    if (source.__figmaInteractionBindings[bindingKey]) return;
    source.__figmaInteractionBindings[bindingKey] = true;

    source.style.cursor = source.style.cursor || "pointer";
    source.addEventListener(eventName, function () {
      if (!isReactionActiveForSource(reaction, source)) return;
      runActions(reaction.actions || [], reaction);
    });
    diagnostics.bound += 1;
  }

  function bindAllReactions() {
    (model.reactions || []).forEach(bindReaction);
  }

  function hasNavigateAction(reaction) {
    return (reaction.actions || []).some(function (action) {
      return action && action.type === "NODE" && action.destinationId && action.navigation !== "CHANGE_TO";
    });
  }

  function bindDelegatedNavigateReactions() {
    // 宿主重新 mount（換一份 html / model）時換掉舊的監聽，避免沿用上一次的 model
    if (document.__figmaDelegatedNavigateHandler) {
      document.removeEventListener("click", document.__figmaDelegatedNavigateHandler, true);
    }

    document.__figmaDelegatedNavigateHandler = function (event) {
      if (!event.target || typeof event.target.closest !== "function") return;

      var current = event.target.closest("[data-fig-id]");
      while (current) {
        var sourceId = current.getAttribute("data-fig-id");
        var reaction = (model.reactions || []).find(function (candidate) {
          return (
            candidate.sourceId === sourceId &&
            candidate.trigger &&
            (candidate.trigger.type === "ON_CLICK" || candidate.trigger.type === "ON_PRESS") &&
            (!candidate.sourcePageId || candidate.sourcePageId === currentPageId) &&
            hasNavigateAction(candidate)
          );
        });

        if (reaction) {
          event.preventDefault();
          event.stopPropagation();
          var action = (reaction.actions || []).find(function (candidate) {
            return candidate && candidate.type === "NODE" && candidate.destinationId && candidate.navigation !== "CHANGE_TO";
          });
          if (action) {
            showPage(action.destinationId, current);
          }
          return;
        }

        current = current.parentElement && typeof current.parentElement.closest === "function" ? current.parentElement.closest("[data-fig-id]") : null;
      }
    };
    document.addEventListener("click", document.__figmaDelegatedNavigateHandler, true);
  }

  finishPageTransition();
  refreshPages();
  getPages().forEach(function (page) {
    setPageVisible(page, page.getAttribute("data-fig-page") === currentPageId);
  });
  bindDelegatedNavigateReactions();
  bindAllReactions();
  if (!(model.reactions || []).length) {
    console.warn("[Figma interactions] No prototype reactions were exported. Check that the selected nodes contain prototype interactions.");
  } else if (diagnostics.bound === 0) {
    console.warn("[Figma interactions] Prototype reactions exist, but no DOM listeners were bound.", diagnostics);
  }
  syncNavigateHelpPages();
  initFigmaSwiperCarousels();
}

// 宿主（例如 GameHelper）用的入口：宿主自己把 html 塞進頁面後呼叫 mount(model)。
// 不傳 model 時讀頁面上的 #figma-interaction-model。
// 這是與宿主的契約，變更前先看 docs/help-page-host-contract.md。
window.figmaHelp = {
  mount: function (model) {
    initializeFigmaInteractions(model || getFigmaInteractionModel());
  }
};
`.trim();

export const px2vwRatioScript = `
function updatePx2VwRatio() {
  const px2vwRatio = window.innerWidth / 1440;
  document.documentElement.style.setProperty('--px2vw-ratio', px2vwRatio);
}
`.trim();

export const px2vwRatioInitScript = `
updatePx2VwRatio();
window.addEventListener('resize', updatePx2VwRatio);
`.trim();

export const withPx2vwRatioScript = (script: string): string => {
  if (script.includes("function updatePx2VwRatio")) {
    return script;
  }

  return script.replace(
    "\n\nfunction initializeFigmaInteractions",
    `\n\n${px2vwRatioScript}\n\nfunction initializeFigmaInteractions`,
  );
};

export const renderInteractionInitScript = (
  options: { includePx2vwRatio?: boolean } = {},
): string => {
  const initScript = [
    options.includePx2vwRatio ? px2vwRatioInitScript : "",
    "initializeFigmaInteractions(getFigmaInteractionModel());",
  ]
    .filter(Boolean)
    .join("\n\n");

  return `function runFigmaInteractionInit() {
${initScript
  .split("\n")
  .map((line) => `  ${line}`)
  .join("\n")}
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", runFigmaInteractionInit, { once: true });
} else {
  runFigmaInteractionInit();
}`;
};

export const renderInteractionScripts = (model: InteractionModel): string => {
  const serializedModel = escapeScriptJson(JSON.stringify(model, null, 2));

  return `<script type="application/json" id="figma-interaction-model">${serializedModel}</script>
<script>
${interactionRuntimeScript}
${renderInteractionInitScript()}
</script>`;
};
