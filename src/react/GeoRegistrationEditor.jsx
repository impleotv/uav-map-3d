import React from "react";
import "./presentation.css";

/** Controlled live comparison controls. The host supplies state for one platform.
 * @param {import("./types.js").GeoRegistrationEditorProps} props */
export function GeoRegistrationEditor({value,branches,onChange,busy=false}) {
  const corrections=branches.filter(b=>b.id!=="original");
  const selected=branches.find(b=>b.selected && b.shown);
  const toggle=(branch,enabled)=>{
    const ids=new Set(value.branches ?? corrections.map(b=>b.id));
    if(enabled) ids.add(branch.id); else ids.delete(branch.id);
    onChange({branches:[...ids],...(!enabled && branch.selected?{branchId:"original"}:{})});
  };
  const style=patch=>selected && onChange({styles:{[selected.id]:patch}});
  return <div className="uav3d-editor uav3d-registration-editor">
    <fieldset disabled={busy}>
      <label>Display mode<select value={value.mode} onChange={e=>onChange({mode:e.target.value})}>
        <option value="original">Original</option><option value="corrected">Corrected</option><option value="all">All</option>
      </select></label>
      <label>Corner rays<select value={value.frustum} onChange={e=>onChange({frustum:e.target.value})}>
        <option value="original">Original sensor</option><option value="selected">Selected registration</option>
        <option value="all">All visible registrations</option><option value="off">Off</option>
      </select></label>
      <label className="uav3d-check"><input type="checkbox" checked={value.legend}
        onChange={e=>onChange({legend:e.target.checked})}/>Comparison legend</label>
      {value.mode==="all"&&corrections.map(b=><label key={b.id} className="uav3d-check">
        <input type="checkbox" checked={b.shown} disabled={!b.visible} onChange={e=>toggle(b,e.target.checked)}/>
        {b.label}{!b.visible?" (hidden by source)":""}</label>)}
      {value.mode!=="original"&&<label>Selected branch<select value={selected?.id??""} onChange={e=>onChange({branchId:e.target.value})}>
        {!selected&&<option value="" disabled>Unavailable</option>}
        {branches.filter(b=>b.visible&&(value.mode==="all"?b.shown:b.id!=="original")).map(b=>
          <option key={b.id} value={b.id}>{b.label}</option>)}
      </select></label>}
      {selected&&<>
        <label>Branch color<input type="color" value={/^#[a-f0-9]{6}$/i.test(selected.color)?selected.color:"#ffffff"}
          onChange={e=>style({color:e.target.value})}/></label>
        <label className="uav3d-check"><input type="checkbox" checked={selected.dashed}
          onChange={e=>style({dashed:e.target.checked})}/>Dashed outline</label>
        <label className="uav3d-check"><input type="checkbox" checked={selected.footprintShown}
          disabled={!selected.validity.footprints} onChange={e=>style({footprints:e.target.checked})}/>Footprint</label>
        <label className="uav3d-check"><input type="checkbox" checked={selected.centerShown}
          disabled={!selected.validity.center} onChange={e=>style({frameCenters:e.target.checked})}/>Frame center</label>
        <button type="button" onClick={()=>style(null)}>Reset branch style</button>
      </>}
      <details>
        <summary>Geographic VMTI</summary>
        <label className="uav3d-check"><input type="checkbox" checked={!!value.vmti}
          onChange={e=>onChange({vmti:e.target.checked?{}:null})}/>Use snapshot targets</label>
        {value.vmti&&Object.entries({enabled:"Targets",centroids:"Centroids",boundingBoxes:"Boxes",
          boundaries:"Boundaries",labels:"Labels",classification:"Classification",confidence:"Confidence",
          tooltips:"Tooltips"}).map(([key,name])=><label key={key}>{name}
            <select value={String(value.vmti[key]??"inherit")} onChange={e=>{
              onChange({vmti:{[key]:e.target.value==="inherit"?undefined:e.target.value==="true"}});
            }}>
              <option value="inherit">{key==="tooltips"?"Default":"Snapshot"}</option>
              <option value="true">Show</option><option value="false">Hide</option>
            </select>
          </label>)}
      </details>
      <details>
        <summary>Registration diagnostics</summary>
        <label className="uav3d-check"><input type="checkbox" checked={!!value.diagnostics}
          onChange={e=>onChange({diagnostics:e.target.checked?{}:null})}/>Use snapshot diagnostics</label>
        {value.diagnostics&&Object.entries({correspondences:"Correspondence points",correctionVectors:"Correction vectors",
          measurements:"Measurements",uncertainty:"Uncertainty"}).map(([key,name])=><label key={key}>{name}
            <select value={String(value.diagnostics[key]??"inherit")} onChange={e=>
              onChange({diagnostics:{[key]:e.target.value==="inherit"?undefined:e.target.value==="true"}})}>
              <option value="inherit">Snapshot</option>
              <option value="true">Show</option><option value="false">Hide</option>
            </select>
          </label>)}
      </details>
    </fieldset>
  </div>;
}
