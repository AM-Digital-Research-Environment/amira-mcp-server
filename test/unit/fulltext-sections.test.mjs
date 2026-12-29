// Where the parts of an extracted full text begin (src/fulltextSections.ts), and
// the offsets get_publication and fetch give for them. The texts imitate what a
// PDF leaves: contents lists, running heads, numbered and translated headings.
import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { buildFixture } from "../fixtures/fixture-data.mjs";
import { hermeticEnv } from "../helpers/env.mjs";
import { connectInMemory } from "../helpers/mcp.mjs";

const { dataDir } = hermeticEnv({ dataDir: true });
const lib = await import("../../server/lib.js");
const { fulltextSections } = lib;

/** `n` lines of running text, about 60 characters each. */
const prose = (n, about = "the herders of the northern borderlands") =>
  `${Array.from({ length: n }, (_, i) => `sentence ${i} says a little more about ${about}`).join("\n")}\n`;
/** The first words at each offset, so a failure shows what was taken for a part. */
const at = (text, options) =>
  Object.fromEntries(Object.entries(fulltextSections(text, options)).map(([part, offset]) => [part, text.slice(offset).split("\n", 1)[0]]));

const FRONT = "Herders and Roads\nA. Author\nAbstract\n";
const REFERENCES = "References\nAuthor, A. 2020. A Book.\nWriter, B. 2021. Another Book.\n";

test("an article: the introduction after the contents list, the conclusion, and what follows it", () => {
  const contents = "1 Introduction\n2\n2 The Road\n5\n3 Conclusion\n19\nReferences\n21\n";
  const text = `${FRONT}${contents}1 Introduction\n${prose(40)}2 The Road\n${prose(120)}3 Conclusion\n${prose(15)}Acknowledgements\n${prose(2)}${REFERENCES}`;
  const parts = fulltextSections(text);
  assert.deepEqual(at(text), { introduction: "1 Introduction", conclusion: "3 Conclusion", back_matter: "Acknowledgements" });
  assert.ok(parts.introduction > text.indexOf("21\n"), "the heading in the contents list is not the introduction");
  assert.ok(parts.conclusion > text.indexOf("2 The Road\nsentence"), "nor is the conclusion listed there");
});

test("headings are recognised in five languages, numbered or not, with a subtitle or without", () => {
  for (const heading of ["Conclusion", "CONCLUSIONS", "6.\u2002 Conclusion", "V. CONCLUSION", "Chapter 8: Conclusions", "Discussion and conclusion",
    "Concluding remarks", "Conclusion: What Roads Do", "Conclusion – what makes a road work", "Conclusions and future research", "By way of conclusion",
    "5 Concluding remarks, including some words on roads", "Conclusion absence and its anticipation", "4. Fazit und Ausblick", "Schlussbemerkungen",
    "Considerações finais", "Conclusão", "CONSIDERACIONES FINALES", "Epilogue", "Coda: Roads Again"]) {
    const text = `${FRONT}${prose(150)}${heading}\n${prose(12)}${REFERENCES}`;
    assert.equal(at(text).conclusion, heading);
  }
  for (const heading of ["Introduction", "I. INTRODUCTION", "Einleitung", "1. Introduction and background", "Introdução", "Introduction: Roads and Herders"]) {
    assert.equal(at(`${FRONT}${heading}\n${prose(100)}`).introduction, heading);
  }
});

test("running text is not a heading, and a part without one is left out", () => {
  for (const line of ["conclusions drawn from the study. The", "Conclusions of this study are open to", "In sum, roads matter",
    "Outlook. URL: example.org/news", "Schluss mit den alten Wegen,", "Introduction of new crops in the"]) {
    const text = `${FRONT}${prose(60)}${line}\n${prose(60)}`;
    assert.deepEqual(fulltextSections(text), {}, line);
  }
  assert.deepEqual(fulltextSections(""), {});
});

test("a running head does not move the conclusion, and an epilogue belongs to it", () => {
  const text = `${FRONT}${prose(400)}Conclusion\n${prose(50)}Conclusion\n${prose(50)}Epilogue\n${prose(20)}${REFERENCES}${prose(40)}References\n${prose(40)}`;
  const parts = fulltextSections(text);
  assert.equal(parts.conclusion, text.indexOf("Conclusion\n"), "the first of the run");
  assert.equal(parts.back_matter, text.indexOf("References\n"), "the list of references is one, however often its head is repeated");
});

test("without a heading, a last paragraph that says \"In conclusion\" is the conclusion", () => {
  const last = "In conclusion, we hope to have shown that roads and herders make each other.";
  const text = `${FRONT}In conclusion, says a paper of 1990, roads are lines.\n${prose(150)}${last}\n${prose(5)}${REFERENCES}`;
  assert.deepEqual(at(text), { conclusion: last, back_matter: "References" });
  assert.equal(at(`${FRONT}${prose(60)}${last}\n${prose(60)}${REFERENCES}`).conclusion, undefined, "not one in the middle of the text");
});

test("closing lines that share a line with their text begin the back matter too", () => {
  const thanks = "Acknowledgement. This article is the outcome of research on roads.", cite = "Cite this article: Author A (2020). Herders and Roads. Roads 6(1), 5–12.";
  const article = `${FRONT}${prose(150)}Conclusion\n${prose(12)}`;
  assert.deepEqual(at(`${article}${thanks}\n${cite}\n`), { conclusion: "Conclusion", back_matter: thanks }, "in an article with footnotes, without a list of references");
  assert.deepEqual(at(`${article}Funding: This work was supported by a road fund.\n${REFERENCES}`).back_matter, "Funding: This work was supported by a road fund.");
  assert.equal(at(`${article}${cite}\n`).back_matter, cite, "how to cite the article, when nothing else follows");
  assert.equal(at(`${article}${REFERENCES}${prose(200)}${cite}\n`).back_matter, "References", "not after a long list of references");
  assert.equal(at(`${FRONT}${prose(120)}${cite}\n${prose(60)}Conclusion\n${prose(12)}`).back_matter, undefined, "nor before the conclusion");
  assert.deepEqual(at(`${FRONT}${prose(100)}Funding for roads is scarce, they say.\n${prose(60)}`), {}, "a sentence that begins with the word is none");
});

test("a volume of papers has an introduction but no conclusion of its own", () => {
  const paper = (n) => `Paper ${n}\nIntroduction\n${prose(60)}Conclusion\n${prose(10)}${REFERENCES}`;
  const text = `Roads: An Edited Volume\nIntroduction\n${prose(30)}${[1, 2, 3, 4].map(paper).join("")}`;
  assert.deepEqual(at(text), { introduction: "Introduction" }, "papers that begin again after a list of references");
  const chapters = `Roads\nIntroduction\n${prose(30)}One\n${prose(100)}Conclusion\n${prose(10)}${REFERENCES}`;
  assert.deepEqual(at(chapters, { collection: true }), { introduction: "Introduction" }, "or a record with editors and no author");
});

test("a text of a million characters takes milliseconds, whatever its lines are like", () => {
  for (const text of [prose(16_000), `${"1 Conclusion ".repeat(80_000)}`, "In sum\n".repeat(140_000), `${" ".repeat(500_000)}\n${"I.".repeat(250_000)}`]) {
    const started = performance.now();
    fulltextSections(text);
    assert.ok(performance.now() - started < 3_000, `${text.slice(0, 20)}…: ${performance.now() - started} ms`);
  }
});

// --- through the tools ---------------------------------------------------------

const fixture = buildFixture(lib.SNAPSHOT_SCHEMA_VERSION);
const BODY = `${FRONT}Introduction\n${prose(40)}The Road\n${prose(120)}Conclusion\n${prose(15)}${REFERENCES}`;
const publications = fixture.data.publications;
publications.push(
  { ...structuredClone(publications[0]), o_id: 512, pub_id: "eref-512", title: "Herders and Roads", fulltext: BODY },
  { ...structuredClone(publications[0]), o_id: 513, pub_id: "eref-513", title: "Roads: An Edited Volume", authors: [],
    editors: [{ label: "Fendler, Ute", o_id: 101 }], fulltext: BODY },
);
fixture.manifest.counts = Object.fromEntries(Object.entries(fixture.data).map(([k, v]) => [k, v.length]));
for (const [name, value] of Object.entries({ manifest: fixture.manifest, ...fixture.data })) {
  await writeFile(path.join(dataDir, `${name}.json`), JSON.stringify(value));
}

test("get_publication and fetch give the offsets, and an offset opens the part", async (t) => {
  const { call, close } = await connectInMemory(lib, { openai: true });
  t.after(close);
  const offsets = fulltextSections(BODY);
  assert.deepEqual(Object.keys(offsets), ["introduction", "conclusion", "back_matter"]);
  const detail = await call("get_publication", { id: "512" });
  assert.deepEqual(detail.fulltext_section_offsets, offsets);
  assert.equal(detail.fulltext, undefined, "the text itself stays opt-in");
  assert.deepEqual((await call("fetch", { id: "pub:512" })).metadata.fulltext_section_offsets, offsets);

  const page = await call("get_publication", { id: "512", include_fulltext: true, fulltext_offset: offsets.conclusion, fulltext_max_chars: 100 });
  assert.match(page.fulltext, /^Conclusion\nsentence 0 /);
  assert.equal(page.fulltext_section_offsets, undefined, "a later page is only the text");
  assert.deepEqual((await call("get_publication", { id: "513" })).fulltext_section_offsets, { introduction: offsets.introduction }, "an edited volume");
  assert.equal((await call("get_publication", { id: "510" })).fulltext_section_offsets, undefined, "a text without headings");
  assert.equal((await call("get_publication", { id: "511" })).fulltext_section_offsets, undefined, "a record without a text");

  process.env.AMIRA_EXPOSURE = "structured";
  try {
    assert.equal((await call("get_publication", { id: "512" })).fulltext_section_offsets, undefined, "nothing about a text that is not shown");
  } finally {
    delete process.env.AMIRA_EXPOSURE;
  }
});
