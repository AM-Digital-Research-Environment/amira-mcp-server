// The opt-in blocks that link a publication to its authors' projects
// (get_publication) and a project to its team's publications (get_project).
// The rules are in src/projectLinks.ts.
import { z } from "zod";
import type { DataStore } from "../data.js";
import { allowStructured } from "../exposure.js";
import { guidanceEnabled } from "../guidance.js";
import { projectsOfAuthors, publicationsOfTeam, type ProjectLink } from "../projectLinks.js";
import type { ProjectRec, PublicationRec } from "../types.js";
import { itemUrl } from "../urls.js";

export const includeProjectsSchema = z.boolean().optional().describe("Add the projects its authors lead or belong to");
export const includePublicationsSchema = z.boolean().optional().describe("Add publications by its team");

const PROJECTS_SHOWN = 8;
const PUBLICATIONS_SHOWN = 12;

const RECORDED = "AMIRA records no link between publications and projects. ";
const EVIDENCE = "Say that the link is through the person, unless named_in_text: then the text itself names the project. Best supported first.";

/** Who links the two, and what else supports it. */
const evidence = ({ leads, members, named, similar }: ProjectLink) => ({
  ...(leads.length ? { led_by: leads } : {}),
  ...(members.length ? { members } : {}),
  ...(named ? { named_in_text: true } : {}),
  ...(similar ? { similar_description: true } : {}),
});

const UNAVAILABLE = { unavailable: "People and projects need the structured exposure level." };

function block(links: ProjectLink[], shown: number, row: (link: ProjectLink) => Record<string, unknown>, what: string) {
  return {
    count: Math.min(links.length, shown),
    total_matches: links.length,
    results: links.slice(0, shown).map(row),
    ...(guidanceEnabled() ? { note: RECORDED + (links.length ? what + EVIDENCE : what) } : {}),
  };
}

/** `include_projects`: the projects of a publication's authors and editors. */
export function authorProjectsBlock(store: DataStore, publication: PublicationRec): Record<string, unknown> {
  if (!allowStructured()) return UNAVAILABLE;
  const links = projectsOfAuthors(store, publication);
  return block(links, PROJECTS_SHOWN, (link) => ({
    id: String(link.project.o_id), omeka_id: link.project.o_id, name: link.project.name,
    ...(link.project.date.start || link.project.date.end ? { date: link.project.date } : {}),
    ...evidence(link), amira_url: itemUrl(link.project.o_id),
  }), links.length ? "These are the projects its authors and editors lead (led_by) or belong to (members). "
    : "No author or editor of this publication leads or belongs to a project.");
}

/** `include_publications`: what a project's leads and members wrote or edited. */
export function teamPublicationsBlock(store: DataStore, project: ProjectRec): Record<string, unknown> {
  if (!allowStructured()) return UNAVAILABLE;
  const links = publicationsOfTeam(store, project);
  return block(links, PUBLICATIONS_SHOWN, (link) => ({
    id: String(link.publication.o_id), omeka_id: link.publication.o_id, title: link.publication.title,
    type: link.publication.type, year: link.publication.year,
    ...evidence(link), amira_url: itemUrl(link.publication.o_id),
  }), links.length ? "These were written or edited by people who lead it (led_by) or belong to it (members), on any subject. "
    : "No publication by its team is in the bibliography.");
}
