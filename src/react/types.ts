import type {Viewer} from "cesium";
import type {ReactNode} from "react";
import type {PresentationDraft} from "../modelTypes.js";
import type {MapConfig} from "../types.js";

export type MapEditorProps = {
  onManageToken?: () => void;
  value: MapConfig;
  onChange: (value:MapConfig) => void;
  busy?: boolean;
  error?: string;
};

export type PresentationAsset = {id:string; name:string; bundled?:boolean};
export type ModelPreviewProps = {
  config: PresentationDraft;
  assetBaseUrl: string;
  cesiumBaseUrl: string;
  onStatus?: (message:string) => void;
  resetViewIcon?: ReactNode;
  /** Optional host customization after viewer creation; the component owns disposal. */
  onReady?: (viewer:Viewer) => void;
};
export interface GeoRegistrationEditorProps {
  value: import("../geoPresentation.js").GeoRegistrationSettings;
  branches: import("../geoPresentation.js").GeoRegistrationBranch[];
  onChange: (patch: import("../geoPresentation.js").GeoRegistrationOptions) => void;
  busy?: boolean;
}

export type PresentationEditorProps = {
  /** Supply live comparison state and patch handler to include the Georegistration tab. */
  geoRegistration?: GeoRegistrationEditorProps;
  value: PresentationDraft;
  onChange: (value:PresentationDraft) => void;
  models?: PresentationAsset[];
  modelURL?: string;
  assetBaseUrl: string;
  cesiumBaseUrl: string;
  busy?: boolean;
  error?: string;
  /** Omit to hide Upload. File selection, storage and URL resolution belong to the host. */
  onImport?: (kind:"model") => void;
  uploadIcon?: ReactNode;
  resetViewIcon?: ModelPreviewProps["resetViewIcon"];
  namePlaceholder?: string;
  nameHelp?: string;
  showPreview?: boolean;
  /** Used by the model-only form; the tabbed editor always validates all tabs. */
  showValidation?: boolean;
  onPreviewReady?: ModelPreviewProps["onReady"];
  /** Replace the built-in appearance panels with controls supplied by the host. */
  renderAppearanceTab?: (tab:"target" | "vmti" | "frustum") => ReactNode;
  /** Host-supplied panels with unique keys, appended to the built-in tabs. */
  extraTabs?: {key:string;label:string;content:ReactNode}[];
  /** Supply both props to include map content settings in the editor. */
  mapConfig?: MapConfig;
  onMapConfigChange?: (value:MapConfig) => void;
};

export type {PresentationDraft} from "../modelTypes.js";

export type PresentationPanelProps = {
  choices: {key:string;label:string}[];
  selectedKey: string;
  onSelect: (key:string)=>void;
  description?: string;
  children?: ReactNode;
  loading?: boolean;
  busy?: boolean;
  error?: string;
  saveDisabled?: boolean;
  resetDisabled?: boolean;
  saveIcon?: ReactNode;
  closeIcon?: ReactNode;
  closeLabel?: string;
  onSave: ()=>void;
  onReset?: ()=>void;
  onClose: ()=>void;
};
export type SceneConfigDraft = Omit<MapConfig,"imageryMaxLevel"> & {
  imageryMode?: "auto" | "earth" | "satellite" | "map" | "custom" | "bing";
  terrainAssetId?: string;
  imageryAssetId?: string;
  imageryExtension?: string;
  imageryMaxLevel?: number | "";
};
export type SceneConfigEditorProps = {
  /** Hosts resolve credentials and provide Automatic and Open Earth. */
  onManageToken?: () => void;
  value: SceneConfigDraft;
  onChange: (value:SceneConfigDraft)=>void;
  assets?: {id:string;name:string;kind:string}[];
  busy?: boolean;
  error?: string;
  storageName?: string;
  onRegisterFolder?: (kind:"terrain"|"imagery",path:string)=>Promise<void>;
  onSave: ()=>void;
  onCancel: ()=>void;
};

export interface PilotViewEditorProps {
  value: import("../pilotSettings.js").PilotDraft;
  onChange: (value: import("../pilotSettings.js").PilotDraft) => void;
  busy?: boolean;
}
