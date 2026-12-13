import type {GeoRegistrationDescriptor, GeoRegistrationSettings} from "./geoPresentation.js";

/** One collapsible legend per viewer. Reconcile platform sections only when their descriptors change. */
export class RegistrationLegend {
  private root?: HTMLDetailsElement;
  private sections=new Map<string,HTMLElement>();

  update(host: HTMLElement | null, id: string, options: GeoRegistrationSettings | undefined, branches: GeoRegistrationDescriptor[], summaries?: ReadonlyMap<string,string[]>) {
    if (!host || !options?.legend) { this.remove(id); return; }
    const doc=host.ownerDocument;
    if (!this.root) {
      const root=this.root=doc.createElement("details");
      root.className="uav3d-registration";
      root.open=host.clientWidth>=520;
      const title=doc.createElement("summary");
      title.textContent="Georegistration";
      root.append(title);
      host.append(root);
    }
    let section=this.sections.get(id);
    if (!section) {
      section=doc.createElement("section");
      this.sections.set(id,section);
      this.root.append(section);
    }
    const heading=doc.createElement("strong");
    heading.textContent=id;
    section.replaceChildren(heading);
    const shown=branches.filter(b=>b.shown);
    for (const branch of shown) {
      const row=doc.createElement("div");
      const swatch=doc.createElement("i");
      swatch.style.borderTopColor=branch.color ?? "white";
      swatch.style.borderTopStyle=branch.dashed?"dashed":"solid";
      const label=doc.createElement("span");
      label.textContent=branch.label;
      row.append(swatch,label);
      const state=doc.createElement("small");
      const missing=[];
      if (branch.footprintEnabled && !branch.validity.footprints) missing.push("footprint");
      if (branch.centerEnabled && !branch.validity.center) missing.push("center");
      if (branch.targetsEnabled && !branch.targets) missing.push("targets");
      const notes=[];
      if (branch.targetsEnabled && branch.targets) {
        const count=branch.targetsShown===branch.targets ? branch.targets : branch.targetsShown+" of "+branch.targets;
        notes.push(count+(branch.targets===1?" target":" targets"));
      }
      if (missing.length) notes.push("Unavailable · "+missing.join(", "));
      else if (!branch.footprintShown && !branch.centerShown && !branch.targetsShown) notes.push("Layers off");
      else if (!branch.footprintShown && branch.centerShown) notes.push("Center only");
      else if (!branch.centerShown && branch.footprintShown) notes.push("Footprint only");
      state.textContent=notes.join(" · ");
      if (state.textContent) row.append(state);
      section.append(row);
      const lines=summaries?.get(branch.id);
      if (lines?.length) {
        const stats=doc.createElement("small");
        stats.className="uav3d-measurements";
        stats.textContent=lines.join("\n");
        section.append(stats);
      }
    }
    const missing=options.mode==="all" ? options.branches?.filter(key=>key!=="original" && !shown.some(b=>b.id===key)) :
      !shown.length && options.mode==="corrected" && options.branchId ? [options.branchId] : [];
    if (!shown.length || missing?.length) {
      const text=doc.createElement("small");
      text.textContent=missing?.length ? "Unavailable · "+missing.join(", ") : "Registration unavailable";
      section.append(text);
    }
  }

  remove(id: string) {
    this.sections.get(id)?.remove();
    this.sections.delete(id);
    if (!this.sections.size) this.destroy();
  }

  destroy() {
    this.root?.remove();
    this.root=undefined;
    this.sections.clear();
  }
}
