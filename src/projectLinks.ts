// Publications and projects, linked through people.
//
// AMIRA records no link between the two: the bibliography comes from the
// university's repositories, the projects from the cluster's own database. What
// it does record is who leads and who belongs to a project, and who wrote or
// edited a publication. So the link given here is that one ("an author leads this
// project"), never that a text came out of a project, and the pairs with better
// evidence come first: a text that names the project, then a project its author
// leads or whose description reads like the publication's.
import type { DataStore } from "./data.js";
import type { LinkedRef, ProjectRec, PublicationRec } from "./types.js";
import { allowFullText } from "./exposure.js";
import { samePerson } from "./names.js";
import { newestFirst } from "./publicationQuery.js";
import { semanticIndex } from "./semantic.js";
import { fold, foldCached } from "./text.js";

export interface ProjectLink {
  project: ProjectRec;
  publication: PublicationRec;
  /** The publication's authors and editors who lead the project. */
  leads: string[];
  /** Those who belong to its team without leading it. */
  members: string[];
  /** The publication's full text names the project. */
  named: boolean;
  /** Either is among the ten of its kind whose descriptions are closest to the other's. */
  similar: boolean;
}

/** Below this a project's name can stand in any text ("Learning"). */
const NAME_MIN = 18;

/** A project's name, and its main title when a subtitle follows, as they would stand in a text. */
function namesOf(project: ProjectRec): string[] {
  const name = fold(project.name).trim();
  return [name, name.split(/[:.?!]| - /, 1)[0]!.trim()].filter((n) => n.length >= NAME_MIN);
}

const same = (a: LinkedRef, b: LinkedRef) => (a.o_id != null && b.o_id != null ? a.o_id === b.o_id : samePerson(a.label, b.label));

function linkOf(store: DataStore, publication: PublicationRec, project: ProjectRec): ProjectLink | null {
  const people = [...publication.authors, ...publication.editors];
  const among = (team: LinkedRef[]) => [...new Set(people.filter((p) => team.some((t) => same(p, t))).map((p) => p.label))];
  const leads = among(project.pis);
  const members = among(project.members).filter((name) => !leads.includes(name));
  if (!leads.length && !members.length) return null;
  const text = allowFullText() && publication.fulltext ? foldCached(publication.fulltext) : "";
  const neighbours = semanticIndex(store)?.neighbours;
  const near = (from: number, to: number) => !!neighbours?.get(from)?.some((n) => n.record.o_id === to);
  return {
    project, publication, leads, members,
    named: !!text && namesOf(project).some((name) => text.includes(name)),
    similar: near(publication.o_id, project.o_id) || near(project.o_id, publication.o_id),
  };
}

/** How well a pair is supported. A project that began after the publication cannot have led to it. */
function support({ project, publication, leads, named, similar }: ProjectLink): number {
  const began = Number(project.date.start?.slice(0, 4)) || 0;
  const later = publication.year != null && began > publication.year;
  return (named ? 8 : 0) + (leads.length ? 2 : 0) + (similar ? 2 : 0) - (later ? 3 : 0);
}

const found = (link: ProjectLink | null): link is ProjectLink => !!link;

/** The projects a publication's authors and editors lead or belong to, best supported first. */
export function projectsOfAuthors(store: DataStore, publication: PublicationRec): ProjectLink[] {
  return store.projects.map((project) => linkOf(store, publication, project)).filter(found)
    .sort((a, b) => support(b) - support(a) || (b.project.date.start ?? "").localeCompare(a.project.date.start ?? "") ||
      a.project.name.localeCompare(b.project.name));
}

/** The publications a project's leads and members wrote or edited, best supported first. */
export function publicationsOfTeam(store: DataStore, project: ProjectRec): ProjectLink[] {
  return store.publications.map((publication) => linkOf(store, publication, project)).filter(found)
    .sort((a, b) => support(b) - support(a) || newestFirst(a.publication, b.publication));
}
