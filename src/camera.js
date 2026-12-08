import { MathUtils, OrthographicCamera, PerspectiveCamera } from "../vendor/three/three.module.js";
import { SITE } from "./site.js";

const initial = { x: 418, z: 315, yaw: -.26, pitch: .89, distance: 720, lift: 0 };
const { clamp, degToRad, lerp, smoothstep } = MathUtils;
const overheadDuration = .25;

export function createCamera(heightAt) {
  const perspective = new PerspectiveCamera(47, 1, 2, 2700);
  const overhead = new OrthographicCamera(-1, 1, 1, -1, 2, 1400);
  overhead.up.set(0, 0, -1);
  const pose = { ...initial };
  let overheadPose = { x: pose.x, z: pose.z, distance: pose.distance };
  let topDown = false;
  let overheadProgress = 0;

  const transitioning = () => overheadProgress !== Number(topDown);
  const navigationLocked = () => topDown || transitioning();

  function frameOverhead() {
    const halfHeight = Math.tan(degToRad(perspective.fov / 2)) * overheadPose.distance;
    overhead.left = -halfHeight * perspective.aspect;
    overhead.right = halfHeight * perspective.aspect;
    overhead.top = halfHeight;
    overhead.bottom = -halfHeight;
    overhead.updateProjectionMatrix();
  }

  function resize(aspect) {
    perspective.aspect = aspect;
    perspective.updateProjectionMatrix();
    frameOverhead();
  }

  function sync() {
    if (overheadProgress === 1) {
      overhead.position.set(overheadPose.x, 530, overheadPose.z);
      overhead.lookAt(overheadPose.x, 0, overheadPose.z);
      overhead.updateMatrixWorld();
      return;
    }
    const blend = smoothstep(overheadProgress, 0, 1);
    const x = lerp(pose.x, overheadPose.x, blend);
    const z = lerp(pose.z, overheadPose.z, blend);
    const pitch = lerp(pose.pitch, Math.PI / 2, blend);
    const heading = Math.atan2(Math.sin(pose.yaw), Math.cos(pose.yaw));
    const yaw = lerp(heading, 0, blend);
    const targetY = heightAt({ x, y: z }) * .74 + 10 + pose.lift * (1 - blend);
    const distance = lerp(pose.distance, overheadPose.distance, blend);
    const orbit = Math.cos(pitch) * distance;
    const cameraX = x + Math.sin(yaw) * orbit;
    const cameraZ = z + Math.cos(yaw) * orbit;
    const minY = heightAt({ x: cameraX, y: cameraZ }) + 12;
    perspective.position.set(cameraX, Math.max(minY, targetY + Math.sin(pitch) * distance), cameraZ);
    perspective.lookAt(x, targetY, z);
    perspective.updateMatrixWorld();
  }

  function toggleOverhead(center, animate = true) {
    topDown = !topDown;
    if (topDown && overheadProgress === 0) {
      overheadPose = { x: center?.x ?? pose.x, z: center?.y ?? pose.z, distance: pose.distance };
      frameOverhead();
    }
    if (!animate) overheadProgress = Number(topDown);
  }

  function advance(seconds) {
    const target = Number(topDown);
    if (!seconds || overheadProgress === target) return false;
    const direction = topDown ? 1 : -1;
    overheadProgress = clamp(overheadProgress + direction * seconds / overheadDuration, 0, 1);
    return true;
  }

  function translate(keys, seconds) {
    if (transitioning()) return false;
    const advance = Number(keys.has("w")) - Number(keys.has("s"));
    const sidestep = Number(keys.has("d")) - Number(keys.has("a"));
    if (!seconds || (!advance && !sidestep)) return false;
    const target = topDown ? overheadPose : pose;
    const step = Math.max(78, target.distance * .53) * seconds / Math.hypot(advance, sidestep);
    move(sidestep * step, -advance * step);
    return true;
  }

  function move(right, back) {
    const target = topDown ? overheadPose : pose;
    const heading = topDown ? 0 : pose.yaw;
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    target.x = clamp(target.x + right * cos + back * sin, 0, SITE.width);
    target.z = clamp(target.z - right * sin + back * cos, 0, SITE.height);
  }

  function pan(dx, dy, viewportHeight) {
    if (transitioning() || !viewportHeight) return;
    const target = topDown ? overheadPose : pose;
    const unitsPerPixel = 2 * Math.tan(degToRad(perspective.fov / 2)) * target.distance / viewportHeight;
    move(-dx * unitsPerPixel, -dy * unitsPerPixel);
  }

  function orbit(dx, dy, turn = 0) {
    if (navigationLocked()) return;
    pose.yaw -= dx * .007 + turn;
    pose.pitch = clamp(pose.pitch + dy * .006, .24, 1.46);
  }

  function wheel(delta, lift) {
    if (transitioning()) return;
    if (lift) {
      if (!topDown) pose.lift = clamp(pose.lift - delta * .28, -34, 175);
    } else zoom(Math.exp(delta * .00145));
  }

  function zoom(scale) {
    if (transitioning()) return;
    const target = topDown ? overheadPose : pose;
    target.distance = clamp(target.distance * scale, 100, 1180);
    if (topDown) frameOverhead();
  }

  function focus(point, distance) {
    const target = topDown ? overheadPose : pose;
    target.x = point.x;
    target.z = point.y;
    target.distance = clamp(distance, 100, 1180);
    if (topDown) frameOverhead();
  }

  function reset(force = false) {
    if (!force && navigationLocked()) return;
    topDown = false;
    overheadProgress = 0;
    Object.assign(pose, initial);
  }

  sync();
  return {
    get camera() { return overheadProgress === 1 ? overhead : perspective; },
    get topDown() { return topDown; },
    get transitioning() { return transitioning(); },
    get navigationLocked() { return navigationLocked(); },
    sync, resize, toggleOverhead, advance, translate, pan, orbit, wheel, zoom, focus, reset
  };
}
