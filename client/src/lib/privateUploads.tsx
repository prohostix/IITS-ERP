import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import api from '@/lib/api';

const signedUrlCache = new Map<string, { url: string; expiresAt: number; tokenKey: string }>();

export function isPrivateUploadUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return false;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.pathname.startsWith('/uploads/') || parsed.pathname.startsWith('/api/v1/uploads/');
    } catch {
      return false;
    }
  }
  return trimmed.startsWith('/uploads/') || trimmed.startsWith('uploads/') || !trimmed.startsWith('/');
}

export function extractUploadFilename(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.pathname.replace(/^\/?(api\/v1\/)?uploads\//, '');
    } catch {
      return trimmed;
    }
  }
  return trimmed.replace(/^\/?(api\/v1\/)?uploads\//, '').split('?')[0];
}

export async function getSignedUploadUrl(
  rawUrl?: string | null,
  options?: { silent?: boolean }
): Promise<string> {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (!isPrivateUploadUrl(trimmed)) return trimmed;

  const filename = extractUploadFilename(trimmed);
  const cached = signedUrlCache.get(filename);
  const now = Date.now();
  if (cached && cached.expiresAt - now > 30_000) {
    return cached.url;
  }

  try {
    const res = await api.post('/uploads/sign', { filename });
    const signedPath: string | undefined = res.data?.data?.url;
    const expiresAt: number = res.data?.data?.expiresAt || now + 240_000;
    if (!signedPath) {
      if (!options?.silent) {
        toast.error(res.data?.message || 'Unable to open document.');
      }
      return '';
    }

    const apiBase = (import.meta.env.VITE_API_URL || '').replace(/\/api\/v1\/?$/, '');
    const fullUrl = apiBase && !signedPath.startsWith('http') ? `${apiBase}${signedPath}` : signedPath;
    signedUrlCache.set(filename, { url: fullUrl, expiresAt, tokenKey: 'cookie' });
    return fullUrl;
  } catch (error: any) {
    const serverMessage = error?.response?.data?.message || error?.message || 'Unable to open document.';
    if (!options?.silent) {
      toast.error(serverMessage);
    }
    return '';
  }
}

export async function openPrivateUpload(rawUrl?: string | null): Promise<void> {
  if (!rawUrl) return;
  const resolved = isPrivateUploadUrl(rawUrl) ? await getSignedUploadUrl(rawUrl) : rawUrl;
  if (resolved) {
    window.open(resolved, '_blank', 'noopener,noreferrer');
  }
}

export function clearSignedUploadCache(): void {
  signedUrlCache.clear();
}

export function useSignedUploadUrl(rawUrl?: string | null): string {
  const [resolvedUrl, setResolvedUrl] = useState<string>(() => {
    if (!rawUrl || isPrivateUploadUrl(rawUrl)) return '';
    return rawUrl;
  });

  useEffect(() => {
    let active = true;
    if (!rawUrl) {
      setResolvedUrl('');
      return;
    }
    if (!isPrivateUploadUrl(rawUrl)) {
      setResolvedUrl(rawUrl);
      return;
    }
    getSignedUploadUrl(rawUrl, { silent: true }).then((url) => {
      if (active) setResolvedUrl(url);
    });
    return () => {
      active = false;
    };
  }, [rawUrl]);

  return resolvedUrl;
}

export function PrivateUploadImg({
  src,
  ...rest
}: React.ImgHTMLAttributes<HTMLImageElement> & { src?: string | null }) {
  const resolved = useSignedUploadUrl(src);
  if (!resolved) return null;
  return <img src={resolved} {...rest} />;
}
