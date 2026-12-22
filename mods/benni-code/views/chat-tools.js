// How much of Claude's work the conversation shows between two messages. One choice for every thread, shared by the
// copies of the mod and kept by Herdr.

import { setShared, shared } from "herdr";

const KEY = "benni-code.tools";

export const TOOL_VISIBILITIES = [
  { id: "all", label: "Tout", detail: "Réflexions, commandes et résultats, repliés par groupe." },
  { id: "failed", label: "Seulement les échecs", detail: "Ce qui a réussi disparaît une fois le tour fini." },
  { id: "none", label: "Aucun outil", detail: "Les messages et les fichiers modifiés." },
  { id: "zen", label: "Zen", detail: "Seulement ce que toi et Claude vous dites." },
];

export const toolVisibility = () => { const kept = shared(KEY); return TOOL_VISIBILITIES.some(({ id }) => id === kept) ? kept : "all"; };
export const chooseToolVisibility = (id) => setShared(KEY, id);
