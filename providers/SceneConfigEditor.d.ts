import type { SceneConfigDraft as Draft, SceneConfigEditor as Editor } from "@impleotv-pm/uav-map-3d/react";
import type { ComponentProps, ReactElement } from "react";
export type SceneConfigDraft = Omit<Draft, "imageryMode" | "ion"> & {
  ion?: Omit<NonNullable<Draft["ion"]>, "accessToken">;
  imageryMode?: Draft["imageryMode"] | "auto" | "earth";
};
export function SceneConfigEditor(
  props: Omit<ComponentProps<typeof Editor>, "value" | "onChange"> & {
    value: SceneConfigDraft;
    onChange: (value: SceneConfigDraft) => void;
  },
): ReactElement;
export function sceneConfigError(draft: SceneConfigDraft): string;
