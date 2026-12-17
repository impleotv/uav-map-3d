import {Cartesian2, Cartesian3, Color, Material, PolylineCollection, type Scene} from 'cesium';

// Match TargetLayer's estimated outlines. Cesium links the translucent
// log-depth variant lazily, so creating a material alone isn't sufficient.
export function warmVmtiShader(scene: Scene) {
  const keeper = scene.primitives.add(new PolylineCollection());
  const before = scene.preRender.addEventListener(() => {
    before();
    // Use the final camera for this draw so frustum culling won't skip it.
    // Both halves of the dash discard every fragment, including in pick passes.
    const camera = scene.camera;
    const distance = Math.max(1, camera.frustum.near) * 2;
    const center = Cartesian3.multiplyByScalar(camera.directionWC, distance, new Cartesian3());
    Cartesian3.add(camera.positionWC, center, center);
    const offset = Cartesian3.multiplyByScalar(camera.rightWC, distance * 0.01, new Cartesian3());
    keeper.add({
      positions: [Cartesian3.subtract(center, offset, new Cartesian3()), Cartesian3.add(center, offset, new Cartesian3())],
      material: Material.fromType('PolylineDash', {
        dashLength: 4, color: Color.TRANSPARENT, gapColor: Color.TRANSPARENT,
      }),
    });
  });
  const after = scene.postRender.addEventListener(() => {
    after();
    // Hiding the collection skips all further draw commands but retains the
    // cached program even when the real target layer removes every outline.
    try {
      // Hovering uses a different shader variant from the translucent pass.
      // Exercise picking once while the invisible line crosses the center.
      const {clientWidth, clientHeight} = scene.canvas;
      if (clientWidth && clientHeight) scene.pick(new Cartesian2(clientWidth / 2, clientHeight / 2));
    } finally {
      keeper.show = false;
    }
  });
  scene.requestRender();
  return () => {
    before();
    after();
    scene.primitives.remove(keeper);
  };
}
