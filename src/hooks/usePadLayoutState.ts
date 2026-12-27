import { useState, useEffect, useCallback, useRef } from 'react';
import { PadLayout, PadGroupId } from '../types';
import {
  loadPadLayout,
  savePadLayout,
  getActiveSlot,
  setActiveSlot,
  LayoutSlot,
} from '../constants/controls';

export function usePadLayoutState(currentSystemKey: string) {
  const loadedSystemRef = useRef<string>(currentSystemKey);
  const [hidePad, setHidePad] = useState(() => {
    try {
      return localStorage.getItem('retro_hide_pad') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('retro_hide_pad', hidePad ? '1' : '0');
    } catch {}
  }, [hidePad]);

  const [slotPortrait, setSlotPortrait] = useState<LayoutSlot>(() => getActiveSlot(false, currentSystemKey));
  const [slotLandscape, setSlotLandscape] = useState<LayoutSlot>(() => getActiveSlot(true, currentSystemKey));
  const [padLayoutPortrait, setPadLayoutPortrait] = useState<PadLayout>(() =>
    loadPadLayout(false, getActiveSlot(false, currentSystemKey), currentSystemKey)
  );
  const [padLayoutLandscape, setPadLayoutLandscape] = useState<PadLayout>(() =>
    loadPadLayout(true, getActiveSlot(true, currentSystemKey), currentSystemKey)
  );
  const [customizing, setCustomizing] = useState(false);
  const [selectedPad, setSelectedPad] = useState<PadGroupId>('dpad');

  const portraitSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const landscapeSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPortraitRef = useRef<{ slot: LayoutSlot; layout: PadLayout; systemKey: string } | null>(null);
  const pendingLandscapeRef = useRef<{ slot: LayoutSlot; layout: PadLayout; systemKey: string } | null>(null);

  const flushPortraitSave = useCallback(() => {
    if (portraitSaveTimerRef.current) {
      clearTimeout(portraitSaveTimerRef.current);
      portraitSaveTimerRef.current = null;
    }
    if (pendingPortraitRef.current) {
      const { slot, layout, systemKey } = pendingPortraitRef.current;
      pendingPortraitRef.current = null;
      savePadLayout(false, slot, layout, systemKey);
    }
  }, []);

  const flushLandscapeSave = useCallback(() => {
    if (landscapeSaveTimerRef.current) {
      clearTimeout(landscapeSaveTimerRef.current);
      landscapeSaveTimerRef.current = null;
    }
    if (pendingLandscapeRef.current) {
      const { slot, layout, systemKey } = pendingLandscapeRef.current;
      pendingLandscapeRef.current = null;
      savePadLayout(true, slot, layout, systemKey);
    }
  }, []);

  useEffect(() => {
    if (loadedSystemRef.current !== currentSystemKey) return;
    if (
      pendingPortraitRef.current &&
      (pendingPortraitRef.current.systemKey !== currentSystemKey ||
        pendingPortraitRef.current.slot !== slotPortrait)
    ) {
      flushPortraitSave();
    }
    pendingPortraitRef.current = { slot: slotPortrait, layout: padLayoutPortrait, systemKey: currentSystemKey };
    if (portraitSaveTimerRef.current) clearTimeout(portraitSaveTimerRef.current);
    portraitSaveTimerRef.current = setTimeout(flushPortraitSave, 250);
  }, [slotPortrait, padLayoutPortrait, currentSystemKey, flushPortraitSave]);

  useEffect(() => {
    if (loadedSystemRef.current !== currentSystemKey) return;
    if (
      pendingLandscapeRef.current &&
      (pendingLandscapeRef.current.systemKey !== currentSystemKey ||
        pendingLandscapeRef.current.slot !== slotLandscape)
    ) {
      flushLandscapeSave();
    }
    pendingLandscapeRef.current = { slot: slotLandscape, layout: padLayoutLandscape, systemKey: currentSystemKey };
    if (landscapeSaveTimerRef.current) clearTimeout(landscapeSaveTimerRef.current);
    landscapeSaveTimerRef.current = setTimeout(flushLandscapeSave, 250);
  }, [slotLandscape, padLayoutLandscape, currentSystemKey, flushLandscapeSave]);

  useEffect(() => {
    return () => {
      flushPortraitSave();
      flushLandscapeSave();
    };
  }, [flushPortraitSave, flushLandscapeSave]);

  useEffect(() => {
    const handleLayoutUpdate = () => {
      const sp = getActiveSlot(false, currentSystemKey);
      const sl = getActiveSlot(true, currentSystemKey);
      loadedSystemRef.current = currentSystemKey;
      setSlotPortrait(sp);
      setSlotLandscape(sl);
      setPadLayoutPortrait(loadPadLayout(false, sp, currentSystemKey));
      setPadLayoutLandscape(loadPadLayout(true, sl, currentSystemKey));
    };
    window.addEventListener('retro_layout_updated', handleLayoutUpdate);
    return () => window.removeEventListener('retro_layout_updated', handleLayoutUpdate);
  }, [currentSystemKey]);

  useEffect(() => {
    const sp = getActiveSlot(false, currentSystemKey);
    const sl = getActiveSlot(true, currentSystemKey);
    loadedSystemRef.current = currentSystemKey;
    setSlotPortrait(sp);
    setSlotLandscape(sl);
    setPadLayoutPortrait(loadPadLayout(false, sp, currentSystemKey));
    setPadLayoutLandscape(loadPadLayout(true, sl, currentSystemKey));
  }, [currentSystemKey]);

  const switchSlotPortrait = useCallback(
    (slot: LayoutSlot) => {
      setSlotPortrait(slot);
      setActiveSlot(false, slot, currentSystemKey);
      setPadLayoutPortrait(loadPadLayout(false, slot, currentSystemKey));
    },
    [currentSystemKey]
  );

  const switchSlotLandscape = useCallback(
    (slot: LayoutSlot) => {
      setSlotLandscape(slot);
      setActiveSlot(true, slot, currentSystemKey);
      setPadLayoutLandscape(loadPadLayout(true, slot, currentSystemKey));
    },
    [currentSystemKey]
  );

  return {
    hidePad,
    setHidePad,
    slotPortrait,
    switchSlotPortrait,
    slotLandscape,
    switchSlotLandscape,
    padLayoutPortrait,
    setPadLayoutPortrait,
    padLayoutLandscape,
    setPadLayoutLandscape,
    customizing,
    setCustomizing,
    selectedPad,
    setSelectedPad,
  };
}
