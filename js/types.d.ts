import Lenis from 'lenis';

export interface CustomLenis extends Lenis {
  animatedScroll: number;
  targetScroll: number;
  velocity: number;
  isScrolling: boolean;
  animate?: {
    stop: () => void;
  };
  time: number;
}

export interface Photo {
  id?: string | number;
  src: string;
  thumb?: string;
  raw_src?: string;
  rawSrc?: string;
  lb_src?: string | null;
  lbSrc?: string | null;
  title: string;
  desc?: string;
  date?: string;
  location?: string;
  aspect_ratio?: number;
  aspectRatio?: number;
  hero_slide?: number | boolean | string;
  heroSlide?: boolean;
  is_hidden?: number | boolean;
  has_original?: boolean;
  original_filename?: string | null;
  original_mime?: string | null;
  original_size?: number | null;
  deleted_at?: string | null;
  category?: string;
  created_at?: string;
  type?: 'photo';
}

export interface Video {
  id?: string | number;
  src: string;
  poster?: string;
  thumb?: string;
  title: string;
  desc?: string;
  date?: string;
  location?: string;
  aspect_ratio?: number;
  aspectRatio?: number;
  music?: string;
  is_hidden?: number | boolean;
  deleted_at?: string | null;
  created_at?: string;
  type?: 'video';
}

export type MediaItem = (Photo & { type: 'photo' }) | (Video & { type: 'video' });

declare global {
  interface Window {
    lenis?: CustomLenis;
    fsLenis?: CustomLenis;
    _scrollbarDragging?: boolean;
    deletePhoto?: (id: string | number, title?: string) => Promise<void>;
    dropZone?: HTMLElement;
    fileInput?: HTMLInputElement;
    previewContainer?: HTMLElement;
    imgPreview?: HTMLImageElement;
    removeBtn?: HTMLElement;
    isAutoRapidScrolling?: boolean;
  }
}
