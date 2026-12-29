import { create } from 'zustand';

export type CameraMode = 'orbit' | 'top' | 'chase0' | 'chase1' | 'driver0' | 'driver1';
interface ViewState {
  camera: CameraMode;
  /** Full detail, or a lighter picture for slow graphics cards. */
  quality: 'high' | 'eco';
  /** Skin shown as a thin transparent shell, with the structure under it. */
  xray: boolean;
  setXray: (x: boolean) => void;
  /** Dark studio with a mirror floor in place of the surroundings (view of the structure). */
  studio: boolean;
  setStudio: (s: boolean) => void;
  setCamera: (c: CameraMode) => void;
  setQuality: (q: 'high' | 'eco') => void;
}
const KEY = 'crashit.quality';
/** The user's choice; otherwise the lighter picture on phones and tablets. */
const stored = (): 'high' | 'eco' => {
  try {
    const q = localStorage.getItem(KEY);
    if (q === 'eco' || q === 'high') return q;
    return matchMedia('(pointer: coarse)').matches ? 'eco' : 'high';
  } catch {
    return 'high';
  }
};
export const useView3D = create<ViewState>((set) => ({
  camera: 'orbit',
  quality: stored(),
  xray: false,
  setXray: (xray) => set({ xray }),
  studio: false,
  setStudio: (studio) => set({ studio }),
  setCamera: (camera) => set({ camera }),
  setQuality: (quality) => {
    try {
      localStorage.setItem(KEY, quality);
    } catch {
      /* storage unavailable */
    }
    set({ quality });
  },
}));
