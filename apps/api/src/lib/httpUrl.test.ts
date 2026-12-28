import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isHttpUrl, normalizeHttpUrl } from "./httpUrl.js";

describe("normalizeHttpUrl", () => {
  it("returns null for empty input", () => {
    assert.equal(normalizeHttpUrl(""), null);
    assert.equal(normalizeHttpUrl("   "), null);
    assert.equal(normalizeHttpUrl(null), null);
  });

  it("prefixes https:// when the scheme is missing", () => {
    assert.equal(normalizeHttpUrl("yourclinic.com"), "https://yourclinic.com");
    assert.equal(normalizeHttpUrl("www.yourclinic.com/book"), "https://www.yourclinic.com/book");
  });

  it("keeps an existing http or https scheme", () => {
    assert.equal(normalizeHttpUrl("https://yourclinic.com"), "https://yourclinic.com");
    assert.equal(normalizeHttpUrl("http://yourclinic.com"), "http://yourclinic.com");
  });

  it("does not duplicate a repeated http(s) prefix", () => {
    assert.equal(normalizeHttpUrl("https://https://yourclinic.com"), "https://yourclinic.com");
    assert.equal(normalizeHttpUrl("http://http://yourclinic.com"), "http://yourclinic.com");
  });
});

describe("isHttpUrl", () => {
  it("accepts host-only links after prefixing", () => {
    assert.equal(isHttpUrl("yourclinic.com"), true);
    assert.equal(isHttpUrl("https://yourclinic.com"), true);
  });

  it("rejects non-http schemes", () => {
    assert.equal(isHttpUrl("javascript:alert(1)"), false);
    assert.equal(isHttpUrl("mailto:hello@clinic.com"), false);
  });
});
