import assert from "node:assert/strict";
import test from "node:test";
import { getFontCdnCssUrls } from "./fontCdn";

const url = (name: string) => `https://img.3yjt.com/fonts/css/${name}.css`;

test("the frame's language picks its font css, like GameHelper does", () => {
  assert.deepEqual(getFontCdnCssUrls("cn"), [url("cn")]);
  assert.deepEqual(getFontCdnCssUrls("KR"), [url("kr")]);
  // jp 沿用 SC，但載的是 jp.css
  assert.deepEqual(
    getFontCdnCssUrls("jp", `<div style="font-family: Noto Sans CJK SC, Roboto">あ</div>`),
    [url("jp")],
  );
});

test("languages without their own font, or no language at all, get default.css", () => {
  assert.deepEqual(getFontCdnCssUrls("en"), [url("default")]);
  assert.deepEqual(getFontCdnCssUrls(undefined), [url("default")]);
  assert.deepEqual(
    getFontCdnCssUrls(undefined, `<div style="font-family: Roboto">a</div>`),
    [url("default")],
  );
});

test("a CDN font the page uses but the language css lacks is added", () => {
  assert.deepEqual(
    getFontCdnCssUrls(
      undefined,
      `<div style="font-family: Noto Sans CJK TC, Roboto">字</div>`,
    ),
    [url("cm")],
  );
  assert.deepEqual(
    getFontCdnCssUrls(
      "cn",
      `<div style="font-family: Noto Sans CJK SC, Roboto">字</div><div style="font-family: &quot;Noto Sans CJK KR&quot;, Roboto">글</div>`,
    ),
    [url("cn"), url("kr")],
  );
  // styles.css 裡用引號包起來的名稱
  assert.deepEqual(
    getFontCdnCssUrls("en", "", `.a { font-family: "Pyidaungsu Numbers", Roboto; }`),
    [url("mm")],
  );
});

test("only font-family declarations count, not text that happens to name a font", () => {
  assert.deepEqual(
    getFontCdnCssUrls(
      "en",
      `<div data-layer="Prompt" style="font-family: Roboto">Prompt</div>`,
    ),
    [url("default")],
  );
});
