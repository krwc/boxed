import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { TriMesh } from './geometry';

const OAK = 0xddc9a3;
const WALNUT = 0xa98963;

export class Preview {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  /** z-up model space parented under a y-up group. */
  private modelGroup = new THREE.Group();
  private boxMesh: THREE.Mesh | null = null;
  private lidMesh: THREE.Mesh | null = null;
  private lidRestZ = 0;
  private lidTravel = 0;
  private openFrac = 0;

  private boxMat = new THREE.MeshStandardMaterial({ color: OAK, roughness: 0.62, metalness: 0 });
  private lidMat = new THREE.MeshStandardMaterial({ color: WALNUT, roughness: 0.58, metalness: 0 });
  private key: THREE.DirectionalLight;
  private rake: THREE.DirectionalLight;
  private composer!: EffectComposer;
  private ao!: GTAOPass;
  /** Set whenever the image needs redrawing; see the render loop. */
  private dirty = true;

  invalidate(): void {
    this.dirty = true;
  }
  /** Key-light direction, kept separate: its position gets rescaled to the
   *  model on every fit, so it cannot double as the direction. Mostly to
   *  the side rather than straight overhead, so the cast shadow reaches
   *  clear of the box instead of hiding underneath it. */
  private keyDir = new THREE.Vector3(0.78, 0.85, 0.3).normalize();

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // No tone mapping: the composer's output pass would apply it to the
    // whole frame including the flat background colour, turning the linen
    // backdrop grey. This palette has no highlights that need filmic
    // rolloff, so the light levels below are simply tuned directly.
    this.renderer.toneMapping = THREE.NoToneMapping;
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color(0xf1ede4);

    // Soft studio surroundings: gives every facet a slightly different
    // reflection, which is what makes shallow grooves legible at all.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.22;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(38, 1, 1, 3000);
    this.camera.position.set(150, 130, 190);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02;
    this.controls.target.set(0, 20, 0);

    const hemi = new THREE.HemisphereLight(0xfff8ec, 0xbfb4a2, 0.22);
    this.scene.add(hemi);

    // Key light, high and to the side: casts the ground shadow.
    this.key = new THREE.DirectionalLight(0xfff2dd, 0.95);
    this.key.position.copy(this.keyDir);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    // Both biases exist to stop a surface shadowing itself, and both do it
    // by moving the shadow away from the surface — too much and the shadow
    // detaches from the contact line, leaving a lit seam in every crease.
    // `fit` tightens the shadow camera's depth range around the model, which
    // buys enough precision that these can stay small. normalBias is set
    // there too, since it is in world units and has to track the box size.
    this.key.shadow.bias = -0.00005;
    this.key.shadow.radius = 3;
    this.scene.add(this.key);
    this.scene.add(this.key.target);

    // Raking light, deliberately shallow and from the opposite side to the
    // key: skims along the walls so each groove throws a hard little shadow
    // onto its own flank. This is what makes flutes and slats read as
    // relief rather than as flat shading.
    this.rake = new THREE.DirectionalLight(0xffffff, 0.55);
    this.rake.position.set(-0.5, 0.16, 0.85).normalize();
    this.scene.add(this.rake);

    const fill = new THREE.DirectionalLight(0xe8f0f2, 0.22);
    fill.position.set(-0.6, 0.5, -0.8).normalize();
    this.scene.add(fill);

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(1200, 64),
      new THREE.ShadowMaterial({ opacity: 0.17 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Our geometry is z-up; three.js is y-up.
    this.modelGroup.rotation.x = -Math.PI / 2;
    this.scene.add(this.modelGroup);

    // Ambient occlusion. Without it a slot floor faces straight up and so
    // is lit exactly like the outer top surface, which makes the visible
    // wedge of floor read as a stray bright triangle instead of a recess.
    // A multisampled target: once EffectComposer is in play the renderer's
    // own `antialias` flag does nothing, because the scene is drawn into
    // these targets rather than the canvas. Without this the fine grooves
    // alias badly into moire.
    const size = this.renderer.getSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      samples: 4,
      type: THREE.HalfFloatType,
    });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.ao = new GTAOPass(this.scene, this.camera);
    this.ao.output = GTAOPass.OUTPUT.Default;
    this.composer.addPass(this.ao);
    this.composer.addPass(new OutputPass());

    let lastW = 0;
    let lastH = 0;
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = container;
      if (w === lastW && h === lastH) return;
      lastW = w;
      lastH = h;
      this.renderer.setSize(w, h);
      // This already resizes every pass, and it does so in *device* pixels:
      // EffectComposer multiplies by the pixel ratio before passing the size
      // down. Calling `ao.setSize(w, h)` afterwards would look harmless and
      // is not — it overwrites the pass's buffers with the CSS size, so on a
      // 2x display the occlusion, normal and denoise targets end up at half
      // linear resolution, a quarter of the pixels, and the upsampled result
      // is visibly blocky.
      this.composer.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.fit();
      this.invalidate();
    };
    new ResizeObserver(resize).observe(container);
    resize();

    // Render on demand. Ambient occlusion, a 2048 shadow map and a
    // multisampled target are far too expensive to redraw 60 times a second
    // for a model that only changes when the user does something — that
    // pins a laptop's GPU for no benefit. Anything that changes the image
    // calls `invalidate()`; damped orbiting keeps firing `change` until it
    // settles, so motion stays smooth.
    this.controls.addEventListener('change', () => {
      // Orbiting and dollying both change the camera distance, and the depth
      // range is derived from it — see `updateClip`.
      this.updateClip();
      this.invalidate();
    });
    this.renderer.setAnimationLoop(() => {
      if (!this.dirty) return;
      this.dirty = false;
      this.controls.update();
      this.composer.render();
    });
  }

  private toGeometry(mesh: TriMesh): THREE.BufferGeometry {
    let geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    geo.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    // Flat, per-face normals. Crease-angle smoothing looks tempting for the
    // sampled curve of a flute, but a rounded corner meets a flat wall
    // tangentially, so the shared vertices get an averaged normal that is
    // wrong for the wall — and a wall is only two triangles, so that error
    // interpolates across the whole face as a visible diagonal seam. Flat
    // normals keep every face exactly as the solid defines it.
    geo = geo.toNonIndexed();
    geo.computeVertexNormals();
    return geo;
  }

  private fittedFor = '';

  /** Keep the current viewing angle but re-frame the camera so the box
   *  fits both the vertical and horizontal field of view. */
  private fit(): void {
    const { w, d, h } = this.lastSize;
    if (w <= 0) return;
    const key = `${w},${d},${h},${this.camera.aspect.toFixed(2)}`;
    if (key === this.fittedFor) return;
    this.fittedFor = key;
    const radius = 0.5 * Math.hypot(w, d, h);
    const vHalf = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const hHalf = Math.atan(Math.tan(vHalf) * this.camera.aspect);
    const dist = (radius / Math.sin(Math.min(vHalf, hHalf))) * 1.15;
    const center = new THREE.Vector3(0, h / 2, 0);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, dist);

    // Wrap the shadow frustum tightly around the box: a fixed frustum
    // would spend most of the shadow map on empty ground and leave the
    // pattern's own shadows blocky.
    const s = this.key.shadow.camera;
    const pad = radius * 1.25;
    s.left = -pad;
    s.right = pad;
    s.top = pad;
    s.bottom = -pad;
    // Fit the shadow depth range to the model too. At 0.5..radius*8 the map
    // covered 598 mm for content occupying 150, and the resulting depth
    // precision needed biases large enough to push the shadow off the
    // contact line — which is what left a lit band along every crease where
    // a pocket floor meets its wall.
    const lightDist = radius * 3;
    s.near = Math.max(0.1, lightDist - radius * 1.4);
    s.far = lightDist + radius * 1.4;
    s.updateProjectionMatrix();
    // With the range tight the biases can come right down. normalBias is in
    // world units, so it is expressed as a fraction of a shadow texel to
    // hold across box sizes: a fixed 0.4 mm was over four texels here and
    // detached the shadow by a fifth of a wall thickness.
    const texel = (2 * pad) / this.key.shadow.mapSize.x;
    this.key.shadow.normalBias = texel * 0.25;
    this.key.position.copy(this.keyDir).multiplyScalar(lightDist).add(center);
    this.key.target.position.copy(center);
    this.key.target.updateMatrixWorld();

    this.updateClip();

    // AO reach scales with the box, so a 40 mm tray and a 300 mm one get
    // the same look rather than the same absolute radius in millimetres.
    //
    // The fraction has to be judged against the features the occlusion is
    // meant to describe, not against the box. At 0.22 this was 16 mm on a
    // box with 2 mm walls and 38 mm slots: occlusion reached almost half a
    // slot out from every crease, so instead of a contact shadow sitting in
    // the corner there was a broad wash beside it, reading as though the
    // shading were misaligned with the geometry. 0.06 keeps the reach at
    // roughly an eighth of a slot at any box size, which tracks the corner.
    const aoRadius = radius * 0.06;
    this.ao.updateGtaoMaterial({
      radius: aoRadius,
      distanceExponent: 1,
      // A sample only occludes if it is within `thickness` of the shaded
      // point in view-space depth, so this is really "how far behind a
      // surface may something be and still darken it". Set larger than the
      // sampling radius — it used to be 2.3x — and the far side of the box
      // shades the near side and every silhouette grows a dark halo, which
      // is the light leaking. Below the radius it stays local.
      thickness: aoRadius * 0.5,
      scale: 1.0,
      // The preview only draws when something changes, so it can afford
      // more rays than a per-frame budget would allow. Halves the noise the
      // denoiser has to smooth over, and denoising is itself a source of
      // bleeding across edges.
      samples: 32,
      distanceFallOff: 1,
      screenSpaceRadius: false,
    });
  }

  /** Fit the depth range to the model.
   *
   *  A perspective depth buffer spends its precision near the near plane, so
   *  a 1..3000 range with the model sitting out at 197..347 left the depth
   *  values there almost flat. GTAO reconstructs view-space position from
   *  depth, so it was reading neighbouring pixels as near-coplanar and
   *  occluding them against each other — noise and leaking, independent of
   *  any AO parameter. Tightening the range to roughly 4:1 fixes the input
   *  rather than tuning around the symptom.
   *
   *  Recomputed from the live camera distance rather than only on fit, so
   *  zooming in keeps both the precision and the model out of the near
   *  plane. */
  private updateClip(): void {
    const { w, d, h } = this.lastSize;
    if (w <= 0) return;
    const radius = 0.5 * Math.hypot(w, d, h);
    const dist = this.camera.position.distanceTo(this.controls.target);
    this.camera.near = Math.max(radius * 0.01, dist - radius * 1.6);
    this.camera.far = dist + radius * 4;
    this.camera.updateProjectionMatrix();
  }

  /**
   * @param lidRestZ z where the closed lid sits (groove bottom)
   * @param lidTravel how far the lid slides out at 100 % open
   */
  update(box: TriMesh, lid: TriMesh | null, size: { w: number; d: number; h: number }, lidRestZ: number, lidTravel: number): void {
    this.lastSize = size;
    this.fit();
    for (const m of [this.boxMesh, this.lidMesh]) {
      if (m) {
        this.modelGroup.remove(m);
        m.geometry.dispose();
      }
    }
    this.lidMesh = null;

    this.boxMesh = new THREE.Mesh(this.toGeometry(box), this.boxMat);
    this.boxMesh.castShadow = this.boxMesh.receiveShadow = true;
    this.boxMesh.position.set(-size.w / 2, -size.d / 2, 0);
    this.modelGroup.add(this.boxMesh);

    if (lid) {
      this.lidMesh = new THREE.Mesh(this.toGeometry(lid), this.lidMat);
      this.lidMesh.castShadow = this.lidMesh.receiveShadow = true;
      this.modelGroup.add(this.lidMesh);
    }
    this.lidRestZ = lidRestZ;
    this.lidTravel = lidTravel;
    this.placeLid();
    this.invalidate();
  }

  private lastSize = { w: 0, d: 0, h: 0 };

  private placeLid(): void {
    if (!this.lidMesh) return;
    this.lidMesh.position.set(
      -this.lastSize.w / 2,
      -this.lastSize.d / 2 - this.openFrac * this.lidTravel,
      this.lidRestZ,
    );
  }

  setOpen(frac: number): void {
    this.openFrac = frac;
    this.placeLid();
    this.invalidate();
  }
}
