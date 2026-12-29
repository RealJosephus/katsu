override width: u32 = 64u;

@group(0) @binding(0) var<storage, read> world: array<mat4x4f>;
@group(0) @binding(1) var<storage, read> inverseBind: array<mat4x4f>;
@group(0) @binding(2) var<storage, read_write> matrices: array<mat4x4f>;

@compute @workgroup_size(width)
fn compose(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < arrayLength(&matrices)) {
    matrices[id.x] = world[id.x] * inverseBind[id.x];
  }
}

struct Vertex {
  position: vec4f,
  normal: vec4f,
}

struct Source {
  vertex: Vertex,
  joints: vec4u,
  weights: vec4f,
}

@group(0) @binding(3) var<storage, read> palette: array<mat4x4f>;
@group(0) @binding(4) var<storage, read> source: array<Source>;
@group(0) @binding(5) var<storage, read> morph: array<Vertex>;
@group(0) @binding(6) var<storage, read_write> stream: array<Vertex>;

// Apply the inverse transpose of the blended linear map. Normalization
// cancels the determinant magnitude, but reflections require its sign.
fn surfaceNormal(m: mat4x4f, n: vec3f) -> vec3f {
  let x = m[0].xyz;
  let y = m[1].xyz;
  let z = m[2].xyz;
  let cofactor = mat3x3f(cross(y, z), cross(z, x), cross(x, y));
  let determinant = dot(x, cofactor[0]);
  var direction = cofactor * n;
  if (determinant < 0.0) {
    direction = -direction;
  }
  // A collapsed plane or a source with no normal has no unique direction.
  if (dot(direction, direction) == 0.0) {
    return vec3f(0.0);
  }
  return normalize(direction);
}

@compute @workgroup_size(width)
fn deform(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&stream)) {
    return;
  }
  let v = source[i];
  let j = v.joints;
  let w = v.weights;
  let matrix = w.x * palette[j.x] + w.y * palette[j.y]
             + w.z * palette[j.z] + w.w * palette[j.w];
  let p = matrix * vec4f(v.vertex.position.xyz + morph[i].position.xyz, 1.0);
  let n = surfaceNormal(matrix, v.vertex.normal.xyz + morph[i].normal.xyz);
  stream[i] = Vertex(vec4f(p.xyz, 1.0), vec4f(n, 0.0));
}
