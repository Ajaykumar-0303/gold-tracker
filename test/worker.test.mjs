import test from "node:test";
import assert from "node:assert/strict";
import { istToday, parseGoodReturns, parseAssociation, parseMjdta, validate } from "../src/worker.js";

test("istToday rolls over at 18:30 UTC", () => {
  assert.equal(istToday(new Date("2026-12-15T18:29:00Z")), "2026-12-15");
  assert.equal(istToday(new Date("2026-12-15T18:31:00Z")), "2026-12-16");
});

test("parseGoodReturns reads per-gram rates and the newest past date", () => {
  const html = "<p>₹11,710 per gram for 22 karat gold</p><p>₹12,784 per gram for 24 karat gold</p><p>₹9,585 per gram for 18 karat gold</p><p>Dec 16, 2026</p><p>Dec 30, 2026</p>";
  const p = parseGoodReturns(html, "2026-12-16");
  assert.deepEqual(p, { g24: 12784, g22: 11710, g18: 9585, pageDate: "2026-12-16" });
  assert.equal(validate(p), null);
});

test("parseAssociation reads the association page", () => {
  const html = "<div>1 Gm Gold 22Kt</div><div>(₹) 11710</div><div>1 Gm Gold 18Kt</div><div>(₹) 9585</div><div>Update Time : 16-12-2026 09:37:00 am</div>";
  const p = parseAssociation(html);
  assert.equal(p.g22, 11710); assert.equal(p.g18, 9585); assert.equal(p.pageDate, "2026-12-16");
  assert.equal(validate(p), null);
});

test("validate rejects nonsense", () => {
  assert.match(validate({ g22: null, g24: null }), /not found/);
  assert.match(validate({ g22: 100, g24: 110 }), /looks wrong/);
  assert.match(validate({ g22: 10000, g24: 12000 }), /ratio/);
});

test("parseMjdta reads hidden rate spans and the script-written date", () => {
  const html = `<span id="goldrate_22ct" class="gold_rate"></span>
    <span class="gold_rate" style="display:none;">11700.00</span>
    <span id="goldrate_18ct" class="gold_rate"></span>
    <span class="silver_rate">165.00</span>
    $('#updatetime').html("17/12/2026 Morning 09:40 AM");`;
  const p = parseMjdta(html);
  assert.equal(p.g22, 11700); assert.equal(p.g18, null); assert.equal(p.silver, 165); assert.equal(p.pageDate, "2026-12-17");
  assert.equal(validate(p), null);
});

test("parseAssociation reads silver", () => {
  const p = parseAssociation("<div>1 Gm Gold 22Kt (₹) 11700</div><div>1 Gm Silver (₹) 165</div><div>Update Time : 17-12-2026 09:40:13 am</div>");
  assert.equal(p.silver, 165);
});
