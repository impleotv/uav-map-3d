# How to use UAV Map 3D

## Try the examples

In a checkout, run `npm ci` and `npm run sample`. Open the local URL printed
by Vite. All examples use the public package API. The npm archive ships
the guides and skill. Use the checkout to run the sample pages.

| Page | What to check |
| --- | --- |
| `/` | Native telemetry, camera modes, ten platforms and 500 detections at 10 Hz |
| `/terrain.html` | Synthetic terrain, decoded KLV, comparison, geographic VMTI and flight history |
| `/presentation.html` | React presentation editor and model preview lifecycle under Strict Mode |
| `/pilot.html` | Aircraft-mounted camera and 3D map with shared offline terrain, lens controls and three HUD layouts |

### Try Pilot View

Pause the flight and use the roll and pitch sliders to bank the aircraft and
move the local-level line. Under **Settings**, try 24 mm and 50 mm, then set
mount pitch to −10°. The nose reference moves above the center. Switch between
Flight, Minimal and Classic, then reduce HUD opacity to zero. Terrain stays
visible. **Missing attitude** should replace it with a warning. Re-enable
attitude and resume with 5 Hz raw telemetry to try the platform smoothing.

### Review a registration

1. Open **Georegistration and terrain**. Pause in **All** and compare the
   footprints with their legend. Use **Corrected** to focus on Registration B.
   Remove and restore B to see how the selection survives missing data.
2. Return to **All**. In **Decoded KLV**, select **Amendment 0** and reverse
   the order. Inspect the aircraft heading and the stable branch colors.
   Compare the source snapshot and effective display in **Presentation model**.
3. Turn on **Labels** and **Confidence**. Click a geographic target and a
   numbered correspondence point to inspect their payloads. Toggle vectors,
   measurements and uncertainty independently.
4. In **Flight history**, change the lookback window, toggle coverage, and
   adjust the heat radius. Clear history and reload samples. Try **Single
   view** to inspect detections independently of comparison.
5. Switch between the local hills and ellipsoid. Lower the camera to see
   terrain occlude the drawings. The demo requires no ion token.

See [host integration](INTEGRATION.md) to replace synthetic input and
[development checks](README.md#development-and-verification) to verify a build.

## Release

Releases publish the scoped package to GitHub Packages as well as creating a
GitHub tag and release. Before the first publish, a maintainer needs:

- Write access to the `@impleotv-pm` GitHub Packages namespace and push access
  to this repository.
- A personal access token (classic) with `write:packages` (and `read:packages`
  to install/verify the package). Configure npm authentication locally with
  `npm login --scope=@impleotv-pm --registry=https://npm.pkg.github.com --auth-type=legacy`;
  enter your GitHub username and use the token as the password. Keep the token
  out of this repository. GitHub release creation also needs `gh auth login`
  or `GITHUB_TOKEN` with repository contents write access.
- Node 22.21+ or 24+, npm, Git, GNU Make, and installed dependencies (`npm ci`).
  Commit changes and set an upstream branch before running the release.

Check package authentication and the planned version before publishing:

```sh
npm whoami --registry=https://npm.pkg.github.com
git fetch --tags
make release-preview
```

Then run:

```sh
make release
```

The release runs tests, type checks and package verification, then publishes
`@impleotv-pm/uav-map-3d` to GitHub Packages and creates the GitHub release.
Verify the published version with
`npm view @impleotv-pm/uav-map-3d version --registry=https://npm.pkg.github.com`.
`npm publish` cannot replace an existing version. If publishing succeeds but a
later release step fails, inspect the tag, GitHub release and package version
before retrying; do not publish a second tarball under the same version.

## Skills

The [uav-map-3d skill](skills/uav-map-3d/SKILL.md) guides a coding agent through
asset hosting, telemetry, [Pilot View](skills/uav-map-3d/references/pilot.md),
decoded amendments, registration, VMTI, history and React integration.
Install the [library and Cesium](README.md#install) separately.

### Install the bundled skill

Prefer the copy that matches your installed archive. In the consuming project run

```sh
npx skills add ./node_modules/@impleotv-pm/uav-map-3d/skills/uav-map-3d --skill uav-map-3d --copy
```

Use your package manager's actual package location if it differs. Copying avoids
leaving a skill symlink dependent on a replaceable node_modules directory. To list
the bundled skill without installing, replace `--skill uav-map-3d --copy` with
`--list`. See the [skills installer documentation](https://github.com/vercel-labs/skills)
for agent selection and project versus global installation.

For manual installation, copy the entire `skills/uav-map-3d` folder, including
`references/`, into your agent's supported project skill directory. The result
must be `<skill-directory>/uav-map-3d/SKILL.md`. Discovery locations and reload
behavior vary by agent; follow that agent's instructions. Merely installing the
library into node_modules does not automatically activate the skill.

### Install from GitHub

To use the repository copy, select the named skill so unrelated repository
skills stay out of the installation. Private repositories use Git credentials.

```sh
npx skills add impleotv/uav-map-3d --skill uav-map-3d
```

### Use and maintain

Example requests after installation:

- “Use the uav-map-3d skill to add an offline UAV scene to this Vite application.”
- “Display our normalized aircraft telemetry and detection targets on the map.”
- “Compare decoded amendments and show selected VMTI targets in our details panel.”
- “Add independent flight path, coverage and heatmap controls to the scene.”
- “Add the library's React presentation editor using our existing settings store.”

Prefer the bundled skill when matching an installed library revision. A skill
installed from GitHub may describe newer APIs. Agents should inspect the installed
package exports, declarations, and locked revision/archive before using features.
Reinstall the bundled skill after a library upgrade; copied skills do not update
automatically. Some local snapshots share a version number, so compare the actual
revision and available exports rather than the version alone.

Maintainers should update the skill with API changes and run `npm run typecheck`
and `npm run verify:package`. Package verification checks bundled references and
typechecks the integration and skill examples against the packed library.
