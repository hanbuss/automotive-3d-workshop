import * as THREE from 'three';

// Bounds are from the actual visible geometry. Both close service views and
// distant exploded views keep a near plane proportional to their empty space.
export function clippingForDepthRange(minDepth, maxDepth, radius) {
  const margin = Math.max(.02, radius * .08);
  return {
    near: minDepth > .01 ? Math.max(.002, minDepth * .45) : .001,
    far: Math.max(20, maxDepth + radius * 4 + margin),
  };
}

export function depthRange(box, camera) {
  const direction = camera.getWorldDirection(new THREE.Vector3());
  let min = Infinity, max = -Infinity;
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        const value = new THREE.Vector3(x, y, z).sub(camera.position).dot(direction);
        min = Math.min(min, value); max = Math.max(max, value);
      }
  return { min, max };
}

export function createAutomotiveEnvironment(renderer) {
  const environment = new THREE.Scene();
  // Neutral dark studio walls with three large photographic softboxes. This
  // map has radiance above 1; a clipped 8-bit gradient cannot make clearcoat
  // reflections distinct from the diffuse pigment response.
  environment.background = new THREE.Color().setRGB(.16, .17, .18);
  const geometry = new THREE.PlaneGeometry(1, 1);
  const materials = [];
  const card = (position, target, width, height, energy) => {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(energy, energy, energy),
      side: THREE.DoubleSide, toneMapped: false,
    });
    materials.push(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position); mesh.lookAt(...target); mesh.scale.set(width, height, 1);
    environment.add(mesh);
  };
  card([-.8, 5.8, .6], [0, 0, 0], 9, 3.8, 3.7);
  card([-1.4, 2.9, 5.4], [0, .6, 0], 7.5, 1.7, 4.8);
  card([2.6, 2.3, -5.1], [0, .6, 0], 5.0, 2.5, 2.6);
  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(environment, .035, .1, 30);
  generator.dispose(); geometry.dispose(); materials.forEach(material => material.dispose());
  return target;
}
