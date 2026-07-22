// @ts-nocheck
import type { TemplateProps } from "../types/invoice";
import Template1 from "./Template1";
import Template2 from "./Template2";
import Template3 from "./Template3";
import Template4 from "./Template4";
import Template5 from "./Template5";

export interface TemplateDef {
  id: string;
  name: string;
  description: string;
  defaultColor: string;
  palette: string[];
  component: React.FC<TemplateProps>;
}

export const templates: TemplateDef[] = [
  {
    id: "bold-banner",
    name: "Bold Banner",
    description: "Full-width color band with a big display name and icon contact row.",
    defaultColor: "#1e90ff",
    palette: ["#1e90ff", "#ec4899", "#f97316", "#16a34a", "#7c3aed", "#0f172a"],
    component: Template1,
  },
  {
    id: "simple-stripe",
    name: "Simple Stripe",
    description: "Bold INVOICE heading, a colored rule, and a solid color footer band.",
    defaultColor: "#3b5bdb",
    palette: ["#3b5bdb", "#0ea5e9", "#dc2626", "#0d9488", "#a16207", "#111827"],
    component: Template2,
  },
  {
    id: "minimal-paper",
    name: "Minimal Paper",
    description: "Warm cream paper, a logo circle, and a clean subtotal breakdown.",
    defaultColor: "#1a1a1a",
    palette: ["#1a1a1a", "#7c2d12", "#0f766e", "#854d0e", "#4338ca", "#9d174d"],
    component: Template3,
  },
  {
    id: "color-band",
    name: "Color Band",
    description: "Teal-style header with a logo mark and a bordered itemized table.",
    defaultColor: "#0d8c7e",
    palette: ["#0d8c7e", "#2563eb", "#be185d", "#c2410c", "#4d7c0f", "#1e3a8a"],
    component: Template4,
  },
  {
    id: "full-breakdown",
    name: "Full Breakdown",
    description: "Top and bottom color bars with a complete subtotal/tax/discount box.",
    defaultColor: "#f97316",
    palette: ["#f97316", "#eab308", "#ef4444", "#0891b2", "#65a30d", "#6d28d9"],
    component: Template5,
  },
];
