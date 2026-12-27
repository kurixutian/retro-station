import { useEffect, useRef } from 'react';
import { soundFX } from '../services/audio/synth';

interface UseGamepadInputOptions {
  isActive: boolean;
  onButtonDown: (name: string) => void;
  onButtonUp: (name: string) => void;
  onToggleMenu?: () => void;
  onShowToast: (msg: string) => void;
}

export function useGamepadInput({
  isActive,
  onButtonDown,
  onButtonUp,
  onToggleMenu,
  onShowToast
}: UseGamepadInputOptions) {
  const prevButtonsRef = useRef<Record<string, boolean>>({});
  const prevGuideRef = useRef(false);

  useEffect(() => {
    let animId = 0;

    const getConnectedGamepad = (): Gamepad | null => {
      try {
        const list = navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
        return list.find((g): g is Gamepad => Boolean(g && g.connected && g.buttons.length > 0)) || null;
      } catch {
        return null;
      }
    };

    const hasConnectedGamepad = () => Boolean(getConnectedGamepad());

    const releaseAllButtons = () => {
      for (const key of Object.keys(prevButtonsRef.current)) {
        if (prevButtonsRef.current[key]) {
          onButtonUp(key);
        }
      }
      prevButtonsRef.current = {};
      prevGuideRef.current = false;
    };

    const pollGamepads = () => {
      animId = 0;
      if (!isActive) return;
      const gp = getConnectedGamepad();
      if (!gp) {
        releaseAllButtons();
        return;
      }

      const btn = (idx: number) => Boolean(gp.buttons[idx]?.pressed);
      const axis = (idx: number) => gp.axes[idx] || 0;

      // W3C Standard Gamepad layout aligned with src/constants/controls.ts:
      // East (1) -> A, South (0) -> B, North (3) -> X, West (2) -> Y
      const curState: Record<string, boolean> = {
        up: btn(12) || axis(1) < -0.45,
        down: btn(13) || axis(1) > 0.45,
        left: btn(14) || axis(0) < -0.45,
        right: btn(15) || axis(0) > 0.45,
        actionA: btn(1),
        actionB: btn(0),
        actionX: btn(3),
        actionY: btn(2),
        btnL: btn(4),
        btnR: btn(5),
        select: btn(8),
        start: btn(9)
      };

      for (const key of Object.keys(curState)) {
        const wasDown = prevButtonsRef.current[key];
        const isDown = curState[key];
        if (isDown && !wasDown) {
          onButtonDown(key);
        } else if (!isDown && wasDown) {
          onButtonUp(key);
        }
      }
      prevButtonsRef.current = curState;

      const guideDown = btn(16);
      if (guideDown && !prevGuideRef.current && onToggleMenu) {
        onToggleMenu();
      }
      prevGuideRef.current = guideDown;

      animId = requestAnimationFrame(pollGamepads);
    };

    const startPollingIfNeeded = () => {
      if (isActive && !animId && hasConnectedGamepad()) {
        animId = requestAnimationFrame(pollGamepads);
      }
    };

    const handleGamepadConnected = (e: GamepadEvent) => {
      onShowToast(`Gamepad Connected: ${e.gamepad.id.slice(0, 24)}`);
      soundFX.save();
      if (isActive && !animId) {
        animId = requestAnimationFrame(pollGamepads);
      }
    };

    const handleGamepadDisconnected = () => {
      onShowToast('Gamepad Disconnected');
      if (!hasConnectedGamepad()) {
        releaseAllButtons();
        if (animId) {
          cancelAnimationFrame(animId);
          animId = 0;
        }
      }
    };

    window.addEventListener('gamepadconnected', handleGamepadConnected);
    window.addEventListener('gamepaddisconnected', handleGamepadDisconnected);

    startPollingIfNeeded();

    return () => {
      window.removeEventListener('gamepadconnected', handleGamepadConnected);
      window.removeEventListener('gamepaddisconnected', handleGamepadDisconnected);
      if (animId) {
        cancelAnimationFrame(animId);
        animId = 0;
      }
      releaseAllButtons();
    };
  }, [isActive, onButtonDown, onButtonUp, onToggleMenu, onShowToast]);
}
