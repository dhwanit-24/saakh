import { useEffect, useState } from 'react';
import { usePhotoUrl } from '../lib/photo';
import { Icon } from './Icon';

const initials = (name: string) => name.split(' ').filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();

// A person's round photo from the private bucket, or their initials.
export function Avatar({ path, name, size = '' }: { path?: string | null; name: string; size?: '' | 'lg' | 'xl' }) {
  const url = usePhotoUrl(path);
  // The initials stay underneath until the photo has loaded (and if it never does)
  return (
    <span className={`avatar ${size}`} aria-hidden="true">{initials(name)}
      {url && <img src={url} alt="" loading="lazy" decoding="async" onError={e => { e.currentTarget.hidden = true; }} />}</span>
  );
}

// Photo: a picker when empty; once chosen, the photo with Change and Remove (owner's rule: a wrong pick is easy
// to undo). The phone offers the camera or the gallery.
export function PhotoField({ currentPath, picked, removed, onPick, onRemove, label = 'Photo' }: {
  currentPath?: string | null; picked: Blob | null; removed: boolean; onPick: (f: File) => void; onRemove: () => void; label?: string;
}) {
  const saved = usePhotoUrl(removed ? null : currentPath);
  const [preview, setPreview] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  // Only a real picture is taken: anything the browser can't open as an image is refused here.
  const pick = async (f: File) => {
    try {
      if (!f.type.startsWith('image/')) throw new Error('not an image');
      (await createImageBitmap(f)).close();
      setBad(false); onPick(f);
    } catch { setBad(true); }
  };
  useEffect(() => {
    if (!picked) { setPreview(null); return; }
    const u = URL.createObjectURL(picked);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [picked]);
  const shown = preview ?? saved ?? (currentPath && !removed ? '' : null); // '' = saved photo still loading
  const input = (id: string) => (
    <input id={id} type="file" accept="image/*" className="sr"
      onChange={e => { const f = e.target.files?.[0]; if (f) pick(f); e.target.value = ''; }} />
  );
  return (
    <div className="field"><span className="lb">{label}</span>
      {shown !== null ? (
        <div className="photo-set">{shown ? <img className="avatar lg" src={shown} alt="Chosen photo" /> : <span className="avatar lg" aria-hidden="true" />}
          <div className="hrow">
            <label className="btn secondary small" htmlFor="photo-change"><Icon name="camera" size={16} />Change{input('photo-change')}</label>
            <button type="button" className="btn text small neg" onClick={onRemove}><Icon name="trash" size={16} />Remove</button>
          </div></div>
      ) : (
        <label className="photo-pick" htmlFor="photo-pick"><Icon name="camera" size={24} />Take a photo or choose one{input('photo-pick')}</label>
      )}
      {bad && <p className="err" role="alert"><Icon name="alert" size={16} /><span>That file isn't a photo. Choose a photo.</span></p>}
    </div>
  );
}
