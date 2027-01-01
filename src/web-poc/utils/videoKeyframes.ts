import type { VideoKeyframe, VideoKeyframesAttachment } from '../../agent-core/index.ts';

function seekTo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      resolve();
    };
    const onError = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      reject(new Error('영상 프레임을 읽어오지 못했습니다.'));
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = timeSec;
  });
}

/**
 * Extracts chronological keyframes on-device from short hobby/sports videos
 * so serverless payload stays compact (~300-500KB) and motion coaching is crisp.
 */
export async function extractVideoKeyframes(
  file: File,
  frameCount = 6,
  maxDim = 640,
  quality = 0.72,
): Promise<VideoKeyframesAttachment> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('지원하지 않는 영상 형식입니다.'));
      video.src = objectUrl;
    });

    const rawDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const sampleWindow = Math.min(rawDuration, 20);
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth || 640, video.videoHeight || 360));
    const width = Math.max(1, Math.round((video.videoWidth || 640) * scale));
    const height = Math.max(1, Math.round((video.videoHeight || 360) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('브라우저 캔버스를 사용할 수 없습니다.');

    const frames: VideoKeyframe[] = [];
    for (let i = 0; i < frameCount; i++) {
      const ratio = frameCount === 1 ? 0.5 : 0.05 + (0.87 * i) / (frameCount - 1);
      const t = Math.min(sampleWindow * ratio, Math.max(0, rawDuration - 0.05));
      await seekTo(video, t);
      ctx.drawImage(video, 0, 0, width, height);
      frames.push({
        timestampSec: Math.round(t * 10) / 10,
        mimeType: 'image/jpeg',
        dataUrl: canvas.toDataURL('image/jpeg', quality),
      });
    }

    return {
      name: file.name,
      durationSec: Math.round(rawDuration * 10) / 10,
      frames,
    };
  } finally {
    video.src = '';
    URL.revokeObjectURL(objectUrl);
  }
}
