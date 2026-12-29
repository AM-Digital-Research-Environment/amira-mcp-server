// MCP prompts: user-invoked research workflows (slash commands in most hosts).
//
// Prompts cost nothing in the per-turn tool budget — they are listed through
// `prompts/list`, not `tools/list` — so they are where multi-step guidance
// belongs: each one chains the existing tools and restates the citation
// contract. Arguments autocomplete (`completion/complete`) from the snapshot's
// own authority names, so a user picks "Baumann, Oliver" rather than guessing
// the stored spelling.
import { completable, type McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { config } from "./config.js";
import { ensureStore, type DataStore } from "./data.js";
import { allowStructured } from "./exposure.js";
import { fold } from "./text.js";

/**
 * How to spend tool calls, restated in every prompt as the IWAC prompts do.
 * Hosts stop a turn after roughly 20 tool calls and count turns of the tool
 * loop, not the calls within one, so batching is what keeps a workflow whole.
 * The ledger tells the reader how much of the answer rests on full reads.
 */
const METHOD =
  "Issue independent tool calls together in one turn (hosts stop after roughly 20 rounds) and sequence only calls " +
  "that need an earlier answer, such as an id. Open the answer with a one-line evidence ledger: how many records " +
  "you read in full, how many you cite from search metadata, and which figures come from facets or counts.";

const CITE_PUBLIC =
  "Cite every record you mention with its `amira_url` as a markdown link, one link per record; use only URLs the " +
  "tools return and never print legacy DRE identifiers. State what the collection does not cover rather than " +
  "implying absence. " +
  METHOD;

/** Curator mode (#26): a private record has no `amira_url`, only an admin link that readers without curator access cannot open. */
const CITE_CURATOR =
  "Cite every public record you mention with its `amira_url` as a markdown link, one link per record. A record with " +
  "`visibility: \"private\"` has no `amira_url`: name it as private with its `admin_url`, which only curators can open, " +
  "rather than as a public source. Use only URLs the tools return and never print legacy DRE identifiers. State what the " +
  "collection does not cover rather than implying absence. " +
  METHOD;

/** The citation rules of every prompt, for the server's access mode. */
const cite = (): string => (config.access === "curator" ? CITE_CURATOR : CITE_PUBLIC);

/** Up to 20 stored names that start with (then contain) the typed prefix.
 * None below the structured exposure level, where the tools withhold these vocabularies too (#56). */
function suggest(key: string, pick: (store: DataStore) => string[]) {
  return async (value: string | undefined): Promise<string[]> => {
    if (!allowStructured()) return [];
    const store = await ensureStore();
    const names = store.cached(`complete:${key}`, () => [...new Set(pick(store))].sort());
    const q = fold(value ?? "");
    const starts = names.filter((n) => fold(n).startsWith(q));
    const contains = q ? names.filter((n) => !fold(n).startsWith(q) && fold(n).includes(q)) : [];
    return [...starts, ...contains].slice(0, 20);
  };
}

const subjectNames = (store: DataStore): string[] =>
  store.subjects.length ? store.subjects.map((s) => s.name) : store.items.flatMap((it) => it.subjects.map((s) => s.label));
const projectNames = (store: DataStore): string[] => store.projects.map((p) => p.name);
const personNames = (store: DataStore): string[] => store.persons.map((p) => p.name);
const placeNames = (store: DataStore): string[] => store.locations.map((l) => l.name);

/** person_profile's caveat: a profile describes AMIRA's records, never the person. */
const PROFILE_CAVEAT =
  "This profile is compiled from the records AMIRA holds. It reflects what the platform catalogues, not the " +
  "person's full work, role or standing, and it is not an evaluation of the person or their scholarship. Gaps " +
  "come from cataloguing and harvesting: the bibliography takes only works from 2019 on filed under the Cluster " +
  "in University of Bayreuth repositories (EPub, ERef), so other publications are missing, those from the " +
  "partner research centres especially, and the absence of a record is not proof of absence. Present the result as records with their AMIRA links, open it with one sentence " +
  "saying it is compiled from AMIRA records and is not an assessment, and do not rank, rate or judge the person.";

const text = (body: string) => ({
  messages: [{ role: "user" as const, content: { type: "text" as const, text: body } }],
});

/**
 * The tools each prompt's workflow cannot do without. A prompt is registered
 * only when the tool profile serves all of them (#56): otherwise it would send
 * the model to tools the host never sees. Supporting steps (facets, the entity
 * graph) are skipped by the model when absent; these are the ones the answer rests on.
 */
export const PROMPT_TOOLS = {
  literature_review: ["search_publications"],
  project_dossier: ["get_project"],
  person_profile: ["resolve_entity", "get_person"],
  place_report: ["list_locations", "search_research_items"],
  transcript_evidence: ["get_text_passages"],
} as const satisfies Record<string, readonly string[]>;

export function registerPrompts(server: McpServer, servedTools: ReadonlySet<string> | null = null): void {
  const served = (prompt: keyof typeof PROMPT_TOOLS) => !servedTools || PROMPT_TOOLS[prompt].every((tool) => servedTools.has(tool));
  if (served("literature_review")) server.registerPrompt(
    "literature_review",
    {
      title: "Literature review from the cluster bibliography",
      description: "Survey what the Africa Multiple bibliography and research data hold on a topic, with cited sources.",
      argsSchema: z.object({
        topic: completable(z.string().describe("Topic or subject heading"), suggest("subjects", subjectNames)),
        year_from: z.string().optional().describe("Earliest publication year (optional)"),
        year_to: z.string().optional().describe("Latest publication year (optional)"),
      }),
    },
    ({ topic, year_from, year_to }) => {
      const years = [year_from && `from ${year_from}`, year_to && `to ${year_to}`].filter(Boolean).join(" ");
      return text(
        `Write a short literature review on "${topic}"${years ? ` (${years})` : ""} from the AMIRA collection.\n\n` +
          "1. get_collection_overview — note the snapshot date and coverage.\n" +
          `2. list_publication_facets (facet: type, then year) with keyword "${topic}"${years ? " and the year range" : ""} to size the field.\n` +
          `3. search_publications with keyword "${topic}" and sort relevance (and subject if a heading fits); page with next_offset. Prefer records with has_fulltext.\n` +
          "4. For the most relevant open-access works, get_text_passages with their typed ids and the topic to quote evidence.\n" +
          `5. search_research_items and find_related (entity_type subject) for research items and connected projects.\n` +
          "6. Group the works by theme and period, name the main authors and projects, and list open questions.\n\n" +
          cite(),
      );
    },
  );

  if (served("project_dossier")) server.registerPrompt(
    "project_dossier",
    {
      title: "Project dossier",
      description: "Profile one research project: team, sections, holdings, places, time span and connections.",
      argsSchema: z.object({ project: completable(z.string().describe("Project name or Omeka id"), suggest("projects", projectNames)) }),
    },
    ({ project }) =>
      text(
        `Prepare a dossier on the research project "${project}".\n\n` +
          `1. search_projects with keyword "${project}" (or get_project if you already have its id).\n` +
          "2. get_project with include_publications — description, team, sections, funders, item counts, sample items and the team's publications.\n" +
          "3. list_years and list_locations with filters.project_id — when and where its material comes from.\n" +
          "4. search_research_items with project_id — representative items; note has_media and media types.\n" +
          "5. resolve_entity (type project) then get_entity_graph — the people, subjects and places it connects to.\n" +
          "6. Summarise scope, holdings, coverage gaps and links to related projects.\n\n" +
          cite(),
      ),
  );

  if (served("person_profile")) server.registerPrompt(
    "person_profile",
    {
      title: "Researcher profile",
      description: "Profile one person: affiliations, projects, publications, credited items and collaborators.",
      argsSchema: z.object({ name: completable(z.string().describe("Person name, either order"), suggest("persons", personNames)) }),
    },
    ({ name }) =>
      text(
        `Profile the researcher "${name}" from the AMIRA collection.\n\n` +
          `1. resolve_entity with query "${name}" and type person. If several candidates match, ask which one is meant.\n` +
          "2. get_person with the chosen id — affiliations, authority identifiers, project and research-section roles, publications, credited items, podcasts, videos, Cluster Chronicles works and collaborators.\n" +
          "3. get_entity_graph with the person id — the subjects, places and projects around their work.\n" +
          "4. search_publications with author — the full publication list, newest first.\n" +
          "5. Summarise research themes, roles (PI, member, author, editor) and main collaborators.\n\n" +
          PROFILE_CAVEAT + "\n\n" +
          cite() + " Display the name in its stored 'Surname, Forename' form.",
      ),
  );

  if (served("place_report")) server.registerPrompt(
    "place_report",
    {
      title: "Place report",
      description: "What the collection holds about a place: items, projects, subjects, periods and media.",
      argsSchema: z.object({ place: completable(z.string().describe("Country, city or region"), suggest("places", placeNames)) }),
    },
    ({ place }) =>
      text(
        `Report what the AMIRA collection holds about "${place}".\n\n` +
          `1. list_locations with keyword "${place}" — the matching place records, their country and item counts.\n` +
          `2. search_research_items with location "${place}" — representative items; use has_media to find those with media files.\n` +
          `3. find_related with entity_type location and value "${place}" — connected projects, subjects and people.\n` +
          `4. list_years with filters.location "${place}" — the periods covered.\n` +
          "5. Summarise holdings by project, type, language and period, and note what is missing.\n\n" +
          cite(),
      ),
  );

  if (served("transcript_evidence")) server.registerPrompt(
    "transcript_evidence",
    {
      title: "Evidence in transcripts and full texts",
      description: "Find and quote passages on a theme across podcast and video transcripts, open-access publications and Cluster Chronicles texts.",
      argsSchema: z.object({ query: z.string().describe("Word or quoted phrase to find") }),
    },
    ({ query }) =>
      text(
        `Find evidence about "${query}" in AMIRA transcripts and full texts.\n\n` +
          `1. search_podcasts, search_videos, search_publications and search_chronicles with keyword "${query}" — keep the records matched in transcript, fulltext or text.\n` +
          "2. get_text_passages with up to ten of their typed ids (podcast:, video:, publication:, chronicle:) and the same keyword; follow next_offset.\n" +
          "3. Quote short passages with their offsets; say who speaks or writes and when.\n" +
          "4. Transcripts may be machine-generated: report transcript_generated_by from get_podcast / get_video when present.\n\n" +
          cite(),
      ),
  );
}
