import React, { useState, useMemo, useEffect, useRef } from 'react';
import { getBoxartUrls, getGameDisplayTitle } from '../../constants/cores';
import { resolveBoxartUrl } from '../../services/boxartResolver';
import { idbGet, idbPut, idbDelete } from '../../services/storage/idb';

interface GameCoverImageProps {
  game: any;
  className?: string;
  imgClassName?: string;
  showBadge?: boolean;
  /** Optional PATCHED pill rendered at top-right (never colliding with showBadge) */
  showPatchedBadge?: boolean;
  /** Optional explicit dimensions to reserve layout space and avoid CLS */
  width?: number;
  height?: number;
  /** Optional srcset for responsive images */
  srcSet?: string;
}

export const GameCoverImage: React.FC<GameCoverImageProps> = ({
  game,
  className = '',
  imgClassName = '',
  showBadge = false,
  showPatchedBadge = false,
  width,
  height,
  srcSet,
}) => {
  const [srcIndex, setSrcIndex] = useState(0);
  const [failedAll, setFailedAll] = useState(false);
  const [cachedUrl, setCachedUrl] = useState<string | null>(null);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const [idbChecked, setIdbChecked] = useState(false);
  const [customCoverFailed, setCustomCoverFailed] = useState(false);
  const [customBoxartFailed, setCustomBoxartFailed] = useState(false);
  const attemptedResolveRef = useRef<string | null>(null);

  // Reset cover state whenever the displayed game changes. cachedUrl MUST be
  // cleared too, or a shuffle/reorder renders the previous game's cached art
  // (and its onLoad would even re-save it under the new game's id).
  useEffect(() => {
    setSrcIndex(0);
    setFailedAll(false);
    setResolvedSrc(null);
    setCachedUrl(null);
    setIdbChecked(false);
    setCustomCoverFailed(false);
    setCustomBoxartFailed(false);
    attemptedResolveRef.current = null;
  }, [game?.id]);

  // Reset customCover failure flag when the custom cover URL changes
  useEffect(() => {
    setCustomCoverFailed(false);
    setFailedAll(false);
  }, [game?.customCover]);

  useEffect(() => {
    setCustomBoxartFailed(false);
    setFailedAll(false);
  }, [game?.customBoxart]);

  useEffect(() => {
    let active = true;
    if (!game?.id) {
      setIdbChecked(true);
      return;
    }
    // Skip IDB lookup when a valid non-failed customCover is already provided.
    if (game?.customCover && !customCoverFailed) {
      setIdbChecked(true);
      return;
    }
    setIdbChecked(false);
    idbGet(`cover:${game.id}`)
      .then((saved) => {
        if (!active) return;
        if (saved && typeof saved === 'string') {
          setCachedUrl(saved);
        }
        setIdbChecked(true);
      })
      .catch(() => {
        if (active) setIdbChecked(true);
      });
    return () => {
      active = false;
    };
  }, [game?.id, game?.customCover, customCoverFailed]);

  const urls = useMemo(() => {
    const list = getBoxartUrls(game);
    if (cachedUrl && !list.includes(cachedUrl)) {
      return [cachedUrl, ...list];
    }
    return list;
  }, [game, cachedUrl]);

  // Last resort when every URL guess 404s: resolve against the real Libretro
  // thumbnail listing (cached per system). Runs once per game per session.
  const attemptBoxartResolve = () => {
    const gid = game?.id;
    if (!gid) {
      setFailedAll(true);
      return;
    }
    if (attemptedResolveRef.current === gid) {
      setFailedAll(true);
      return;
    }
    attemptedResolveRef.current = gid;
    resolveBoxartUrl(game)
      .then((url) => {
        if (attemptedResolveRef.current !== gid) return;
        if (url) setResolvedSrc(url);
        else setFailedAll(true);
      })
      .catch(() => {
        if (attemptedResolveRef.current === gid) setFailedAll(true);
      });
  };

  const isPatched = Boolean(
    showPatchedBadge &&
      (game?.isPatched || (game?.hasEnhancedCopy && game?.launchMode === 'enhanced'))
  );

  const customCoverSrc = game?.customCover && !customCoverFailed ? game.customCover : null;
  const customBoxartSrc =
    game?.customBoxart &&
    !customBoxartFailed &&
    (!customCoverFailed || game.customBoxart !== game.customCover)
      ? game.customBoxart
      : null;

  // Wait for idbChecked before firing remote URL guesses.
  const remoteFallbackUrl = idbChecked ? (resolvedSrc || urls[srcIndex]) : undefined;
  const currentUrl = customCoverSrc || customBoxartSrc || cachedUrl || remoteFallbackUrl;

  if (!idbChecked && !customCoverSrc && !customBoxartSrc) {
    return (
      <div
        className={`relative w-full h-full bg-[#121216] overflow-hidden select-none ${className}`}
        aria-hidden="true"
      />
    );
  }

  if (!currentUrl || failedAll) {
    const sysLabel = (game?.shortSystem || 'ROM').toUpperCase();
    const displayTitle = getGameDisplayTitle(game) || 'Untitled ROM';
    return (
      <div
        className={`relative w-full h-full bg-[#121216] flex flex-col justify-between p-2.5 overflow-hidden select-none ${className}`}
      >
        {/* Subtle cartridge top grip ridges */}
        <div className="flex items-center justify-between gap-1.5">
          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold tracking-wider bg-zinc-900 text-zinc-200 border border-white/15">
            {sysLabel}
          </span>
          {isPatched ? (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-black tracking-wide bg-emerald-400/15 text-emerald-200 border border-emerald-300/30">
              PATCHED
            </span>
          ) : <div className="flex flex-col gap-0.5 w-8 opacity-30" aria-hidden="true">
            <div className="h-[2px] rounded-full bg-zinc-400" />
            <div className="h-[2px] rounded-full bg-zinc-400" />
            <div className="h-[2px] rounded-full bg-zinc-400" />
          </div>}
        </div>

        {/* Minimalist inline SVG cartridge silhouette */}
        <div className="flex-1 flex items-center justify-center my-1" aria-hidden="true">
          <svg viewBox="0 0 64 64" className="w-12 h-12 text-zinc-700/80" fill="none">
            <path
              d="M14 10h28l8 8v34a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4V14a4 4 0 0 1 4-4Z"
              fill="#1b1b22"
              stroke="currentColor"
              strokeWidth="2"
            />
            <rect x="18" y="22" width="28" height="20" rx="2" fill="#0d0d11" stroke="currentColor" strokeWidth="1.5" />
            <path d="M22 14h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <path d="M26 49h12l-6 5-6-5Z" fill="currentColor" opacity="0.55" />
          </svg>
        </div>

        {/* Clean game label on cartridge */}
        <div className="rounded-md bg-zinc-950/90 border border-white/10 px-2 py-1.5">
          <p className="text-[11px] leading-tight font-semibold text-zinc-200 line-clamp-2 break-words text-center">
            {displayTitle}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative w-full h-full overflow-hidden flex items-center justify-center bg-black ${className}`}
    >
      <img
        src={currentUrl}
        srcSet={srcSet}
        alt={getGameDisplayTitle(game)}
        onLoad={() => {
          if (
            currentUrl &&
            game?.id &&
            currentUrl !== cachedUrl &&
            currentUrl !== game?.customCover &&
            currentUrl !== game?.customBoxart &&
            !currentUrl.startsWith('data:')
          ) {
            // Persist whatever works (resolver hit or fresh guess URL) so
            // reloads don't re-resolve and cloud sync can propagate it.
            idbPut(`cover:${game.id}`, currentUrl).catch(() => {});
          }
        }}
        onError={() => {
          if (customCoverSrc && currentUrl === customCoverSrc) {
            setCustomCoverFailed(true);
            return;
          }
          if (customBoxartSrc && currentUrl === customBoxartSrc) {
            setCustomBoxartFailed(true);
            return;
          }
          if (cachedUrl) {
            setCachedUrl(null);
            if (game?.id) {
              idbDelete(`cover:${game.id}`).catch(() => {});
            }
            if (urls.length === 0) {
              attemptBoxartResolve();
            }
            return;
          }
          if (resolvedSrc) {
            // The listing-verified URL also failed (stale cache) — give up
            setResolvedSrc(null);
            setFailedAll(true);
            return;
          }
          if (srcIndex + 1 < urls.length) {
            setSrcIndex((i) => i + 1);
          } else {
            attemptBoxartResolve();
          }
        }}
        className={`w-full h-full object-cover ${
          imgClassName.includes('object-') || imgClassName.includes('hero-art-pan')
            ? ''
            : 'object-center'
        } ${imgClassName}`}
        loading="lazy"
        decoding="async"
        width={width}
        height={height}
      />
      {showBadge && (
        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md text-[11px] font-bold bg-[#0a0a0c]/90 text-white border border-white/15">
          {game?.shortSystem || 'ROM'}
        </span>
      )}
      {isPatched && (
        <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-mono font-black tracking-wide bg-emerald-950/90 text-emerald-200 border border-emerald-300/40 pointer-events-none">
          PATCHED
        </span>
      )}
    </div>
  );
};
