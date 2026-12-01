/* Deterministic lifecycle checks for GLB loads. Pixel quality needs browser review. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function boot() {
  const pending = new Map();
  const requests = [];
  const frames = new Map();
  const events = {};
  let frameId = 0;
  let renders = 0;
  function element() {
    const classes = new Set();
    return {
      isConnected: true,
      dataset: {},
      style: {},
      attributes: {},
      events: {},
      classList: {
        add(name) { classes.add(name); },
        remove(name) { classes.delete(name); },
        contains(name) { return classes.has(name); },
      },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, fn) { this.events[name] = fn; },
      appendChild(child) { child.parentNode = this; },
      getBoundingClientRect() { return { width: 280, height: 280 }; },
    };
  }
  let host = element();
  class Object3D {
    constructor(slug) {
      this.slug = slug;
      this.children = [];
      this.matrixWorld = {};
      this.position = { x: 0, y: 0, z: 0, set() {} };
      this.rotation = { x: 0, y: 0, z: 0 };
      this.shadow = { mapSize: { set() {} }, camera: {} };
    }
    add(...children) { for (const child of children) { this.children.push(child); child.parent = this; } }
    clear() { this.children = []; }
    clone(deep) {
      const copy = new Object3D(this.slug);
      copy.isMesh = this.isMesh;
      copy.material = this.material;
      copy.geometry = this.geometry;
      if (deep) copy.add(...this.children.map((child) => child.clone(true)));
      return copy;
    }
    traverse(fn) { fn(this); for (const child of this.children) child.traverse(fn); }
    updateMatrixWorld() {}
    attach(object) {
      if (object.parent) object.parent.children = object.parent.children.filter((child) => child !== object);
      this.add(object);
    }
    lookAt() {}
    updateProjectionMatrix() {}
  }
  class Matrix4 {
    copy() { return this; }
    invert() { return this; }
    multiplyMatrices() { return this; }
  }
  class Box3 {
    constructor() { this.empty = true; }
    union() { this.empty = false; return this; }
    isEmpty() { return this.empty; }
    getCenter(target) { Object.assign(target, { x: .2, y: .1, z: -.6 }); }
    clone() { return this; }
    applyMatrix4() { return this; }
  }
  const renderers = [];
  class WebGLRenderer {
    constructor() {
      this.domElement = element();
      this.shadowMap = {};
      renderers.push(this);
    }
    setPixelRatio() {}
    setClearColor() {}
    setSize() {}
    render() { renders++; }
    dispose() {}
  }
  class GLTFLoader {
    setMeshoptDecoder() { return this; }
    loadAsync(url) {
      const slug = path.basename(new URL(url).pathname, '.glb');
      requests.push(slug);
      return new Promise((resolve, reject) => pending.set(slug, { resolve, reject }));
    }
  }
  const doc = {
    hidden: false,
    querySelector() { return host; },
    addEventListener(name, fn) { events[name] = fn; },
  };
  const context = vm.createContext({
    THREE: {
      WebGLRenderer,
      Matrix4,
      Box3,
      Scene: Object3D,
      Group: Object3D,
      OrthographicCamera: Object3D,
      HemisphereLight: Object3D,
      DirectionalLight: Object3D,
      Mesh: Object3D,
      CircleGeometry: Object3D,
      ShadowMaterial: Object3D,
    },
    GLTFLoader,
    MeshoptDecoder: {},
    URL,
    document: doc,
    window: { devicePixelRatio: 2, addEventListener(name, fn) { events[name] = fn; } },
    requestAnimationFrame(fn) { const id = ++frameId; frames.set(id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  const source = fs.readFileSync(path.join(__dirname, '../js/remaster-3d.js'), 'utf8')
    .replace(/^import .*;\s*$/gm, '')
    .replaceAll('import.meta.url', '"https://game.test/js/remaster-3d.js"');
  vm.runInContext(source + '\nwindow.inspect = () => ({ plateGroup, committed, generation });', context);
  return {
    sync(slices = [], mode = 'pizza', screen = 'KITCHEN') {
      return context.window.RhythmOven3D.sync({ screen, mode, plates: [{ slices }] });
    },
    scene(slug) { return new Object3D(slug); },
    mesh(name) {
      const object = new Object3D(name);
      object.isMesh = true;
      object.material = { name };
      object.geometry = { boundingBox: new Box3(), computeBoundingBox() {} };
      return object;
    },
    resolve(slug, scene = new Object3D(slug)) { pending.get(slug).resolve({ scene }); },
    reject(slug) { pending.get(slug).reject(new Error('asset unavailable')); },
    frames() {
      for (const [id, fn] of frames) { frames.delete(id); fn(); }
    },
    replaceHost() { host.isConnected = false; host = element(); return host; },
    get host() { return host; },
    get renderer() { return renderers[0]; },
    get state() { return context.window.inspect(); },
    get renderCount() { return renders; },
    requests,
    events,
  };
}
const turn = () => new Promise((resolve) => setImmediate(resolve));

test('a superseded GLB load cannot replace the latest plate and exact tick rotations', async () => {
  const game = boot();
  const old = game.sync(['half']);
  const latest = game.sync(['quarter', 'eighthRest']);
  game.resolve('plate_olive');
  game.resolve('pizza_half');
  await old;
  game.frames();
  assert.equal(game.host.classList.contains('is-3d-ready'), false);
  game.resolve('pizza_quarter');
  game.resolve('pie_eighth');
  await latest;
  game.frames();
  const displayed = game.state.plateGroup.children[0].children;
  assert.deepEqual(displayed.map((x) => x.slug), ['plate_olive', 'pizza_quarter', 'pie_eighth']);
  assert.equal(displayed[1].rotation.y, -Math.PI / 4);
  assert.equal(displayed[2].rotation.y, -5 * Math.PI / 8);
  assert.equal(displayed[1].position.y, .075);
  assert.equal(game.host.dataset.renderer, '3d');
  assert.equal(game.requests.filter((name) => name === 'plate_olive').length, 1);
});

test('rerendering the same ingredients reparents one canvas without loading twice', async () => {
  const game = boot();
  const ready = game.sync(['quarter']);
  game.resolve('plate_olive');
  game.resolve('pizza_quarter');
  await ready;
  game.frames();
  const canvas = game.renderer.domElement;
  const replacement = game.replaceHost();
  await game.sync(['quarter']);
  game.frames();
  assert.equal(canvas.parentNode, replacement);
  assert.equal(replacement.dataset.renderer, '3d');
  assert.equal(game.requests.length, 2);
  assert.equal(canvas.style.pointerEvents, 'none');
});

test('failed food model keeps the readable fallback when an older scene exists', async () => {
  const game = boot();
  const ready = game.sync(['quarter']);
  game.resolve('plate_olive');
  game.resolve('pizza_quarter');
  await ready;
  game.frames();
  game.replaceHost();
  const next = game.sync(['half']);
  game.reject('pizza_half');
  await next;
  game.events.resize();
  game.frames();
  assert.equal(game.host.dataset.renderer, 'fallback');
  assert.equal(game.host.classList.contains('is-3d-ready'), false);
});

test('context loss cancels pending loads and restoration recommits the current plate', async () => {
  const game = boot();
  const pending = game.sync(['quarter']);
  let prevented = false;
  game.renderer.domElement.events.webglcontextlost({ preventDefault() { prevented = true; } });
  game.resolve('plate_olive');
  game.resolve('pizza_quarter');
  await pending;
  game.frames();
  assert.equal(prevented, true);
  assert.equal(game.renderCount, 0);
  assert.equal(game.host.dataset.renderer, 'fallback');
  game.renderer.domElement.events.webglcontextrestored();
  await turn();
  game.frames();
  assert.equal(game.host.dataset.renderer, '3d');
  assert.equal(game.requests.length, 2);
});

test('leaving the kitchen while assets load prevents a late scene from appearing', async () => {
  const game = boot();
  const pending = game.sync(['wholeRest'], 'pie');
  await game.sync([], 'pizza', 'MAIN');
  game.resolve('plate_berry');
  game.resolve('pie_whole');
  await pending;
  game.frames();
  assert.equal(game.renderCount, 0);
  assert.equal(game.host.classList.contains('is-3d-ready'), false);
});


test('music ink stays upright while its food wedge retains the exact sector rotation', async () => {
  const game = boot();
  const source = game.scene('pizza_quarter');
  source.add(game.mesh('Bake · enamel'), game.mesh('Bake · noteink'), game.mesh('Bake · sauce'));
  const pending = game.sync(['quarter']);
  game.resolve('plate_olive');
  game.resolve('pizza_quarter', source);
  await pending;
  game.frames();
  const slice = game.state.plateGroup.children[0].children[1];
  const pivot = slice.children.find((object) => object.name === 'Upright music notation');
  assert.ok(pivot);
  assert.equal(slice.rotation.y, -Math.PI / 4);
  assert.equal(pivot.rotation.y, Math.PI / 4);
  assert.equal(pivot.position.z, -.6);
  assert.deepEqual(pivot.children.map((object) => object.material.name), ['Bake · noteink']);
  assert.equal(source.children.length, 3, 'cached source is preserved for later copies');
  assert.equal(source.children[1].parent, source);
  assert.equal(game.host.dataset.renderer, '3d');
});
