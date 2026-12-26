// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: profile pictures over the size limit are made smaller.
//
// The picker used to refuse a picture over the limit with a short pop-up that
// was easy to miss, and the old picture stayed. A still picture is now scaled
// down until it fits. An animated one can't be redrawn without losing its
// frames, so it is still refused.
// ═══════════════════════════════════════════════════════════

const SIDES = [1024, 768, 512, 384];

export default {

// A file that fits maxMb: the same one, or a smaller copy. Null when it
// can't be made to fit.
async _bazaarFitPicture(file, maxMb) {
  const limit = maxMb * 1024 * 1024;
  if (file.size <= limit) return file;
  if (!this._canvasReadsBack()) return null; // it would come out as noise (#6006)
  let bmp = null;
  try {
    if (this._isAnimatedImageBytes(await file.arrayBuffer())) return null;
    bmp = await createImageBitmap(file);
    const longest = Math.max(bmp.width, bmp.height);
    // JPEG has no transparency to lose. Anything else tries PNG, then WebP.
    const types = file.type === 'image/jpeg' ? ['image/jpeg'] : ['image/png', 'image/webp'];
    for (const side of SIDES) {
      const k = Math.min(1, side / longest);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bmp.width * k));
      canvas.height = Math.max(1, Math.round(bmp.height * k));
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high'; // without it thin lines come out broken
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      for (const type of types) {
        const blob = await new Promise((done) => canvas.toBlob(done, type, 0.92));
        if (!blob || blob.size > limit) continue;
        const ext = { 'image/jpeg': 'jpg', 'image/webp': 'webp' }[blob.type] || 'png';
        return new File([blob], `avatar.${ext}`, { type: blob.type });
      }
    }
    return null;
  } catch {
    return null; // not a picture this browser can read
  } finally {
    bmp?.close?.();
  }
},

// The same for Edit Profile: use() gets the file, and Save waits until it has
// (_bazaarFitting). A refusal also stays written next to the Save button.
_bazaarFitAvatarPick(file, use) {
  this._bazaarFitting = this._bazaarFitThenUse(file, use);
},

async _bazaarFitThenUse(file, use) {
  const maxMb = this._avatarMaxMb();
  const pick = (this._bazaarAvatarPick = (this._bazaarAvatarPick || 0) + 1);
  const fitted = file.size <= maxMb * 1024 * 1024 ? file : await this._bazaarFitPicture(file, maxMb);
  if (pick !== this._bazaarAvatarPick) return; // picked another, cleared it or closed the window
  if (fitted) return void use(fitted);
  const message = t('toasts.image_too_large', { max: maxMb });
  this._showToast(message, 'error', null, 9000);
  const status = document.getElementById('avatar-save-status');
  if (status) { status.textContent = message; status.style.color = 'var(--danger, red)'; }
},

};
