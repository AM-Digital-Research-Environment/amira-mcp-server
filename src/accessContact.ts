// Who to ask for the material a research item describes, by the rule of the website's
// "Who to ask" (DRE-theme, helper/RecordAccess.php): the contact set by hand on the
// project, else its principal investigators, else the DRE. In October 2026 visitors
// wrote to the museums and universities named on the records, which keep the material
// but do not answer requests; a client that reads only the record sends them there too.
import type { ProjectRec } from "./types.js";
import { itemUrlOrNull } from "./urls.js";

const DRE = "the DRE (africamultiple-digital@uni-bayreuth.de)";

export function accessContact(project: ProjectRec | null | undefined): Record<string, unknown> {
  const setByHand = project?.access_contacts ?? [];
  const people = setByHand.length ? setByHand : project?.pis ?? [];
  return {
    ask: people.map((p) => ({ name: p.label, role: setByHand.length ? "Access contact" : "Principal investigator", amira_url: itemUrlOrNull(p.o_id) })),
    note: (people.length ? `Write to these people about the material or, if nobody replies, to ${DRE}.` : `Write to ${DRE} about the material.`) +
      // A contact set by hand can belong to the holding institution.
      (setByHand.length ? "" : " Not to the institution that keeps it: it does not answer requests."),
  };
}
