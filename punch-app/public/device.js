// Camera and GPS. Both need HTTPS (or localhost) and the person's permission.

export class DeviceError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Watches GPS for a few seconds and returns the most accurate fresh reading. */
export function readLocation({ goodEnough = 20, timeout = 12000 } = {}) {
  if (!navigator.geolocation || !window.isSecureContext) return Promise.reject(new DeviceError('gps_unavailable'));
  return new Promise((resolve, reject) => {
    let best = null;
    let failure = 'gps_unavailable';
    const finish = () => {
      clearTimeout(timer);
      navigator.geolocation.clearWatch(watch);
      if (best) resolve(best);
      else reject(new DeviceError(failure));
    };
    const timer = setTimeout(finish, timeout);
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (!best || coords.accuracy < best.accuracy) {
          best = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy };
        }
        if (best.accuracy <= goodEnough) finish();
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          failure = 'gps_denied';
          finish();
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout },
    );
  });
}

export async function openCamera(video, facingMode) {
  if (!navigator.mediaDevices?.getUserMedia) throw new DeviceError('camera_unavailable');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode, width: { ideal: 1280 }, height: { ideal: 960 } },
    });
  } catch (err) {
    throw new DeviceError(err.name === 'NotAllowedError' ? 'camera_denied' : 'camera_unavailable');
  }
  video.srcObject = stream;
  await video.play();
  return () => stream.getTracks().forEach((t) => t.stop());
}

/** Takes the 3:4 middle of the picture, which is what the person sees on screen. */
export function takePhoto(video) {
  const { videoWidth: w, videoHeight: h } = video;
  if (!w || !h) throw new DeviceError('camera_unavailable');
  const cropW = Math.min(w, (h * 3) / 4);
  const cropH = (cropW * 4) / 3;
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 640;
  canvas.getContext('2d').drawImage(video, (w - cropW) / 2, (h - cropH) / 2, cropW, cropH, 0, 0, 480, 640);
  return canvas.toDataURL('image/jpeg', 0.88);
}
