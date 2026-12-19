import { useEffect, useRef, useState } from 'react';
import { Sliders, RotateCcw, WifiOff, Clock, CalendarOff, Play } from 'lucide-react';
import type { DemoScenario } from '../types';

interface DemoMenuProps {
  disconnected: boolean;
  isWaiting: boolean;
  missingDeadline: boolean;
  onSelectScenario: (scenario: DemoScenario) => void;
}

export function DemoMenu({
  disconnected,
  isWaiting,
  missingDeadline,
  onSelectScenario,
}: DemoMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const choose = (scenario: DemoScenario) => {
    onSelectScenario(scenario);
    setOpen(false);
  };

  return (
    <div className="demo-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className="demo-trigger"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <Sliders size={14} aria-hidden="true" />
        <span>Demo</span>
      </button>

      {open && (
        <div className="demo-popover" role="menu" aria-label="Demo scenarios">
          <button
            type="button"
            role="menuitem"
            className={`demo-item ${!isWaiting && !disconnected && !missingDeadline ? 'is-active' : ''}`}
            onClick={() => choose('active')}
          >
            <Play size={14} aria-hidden="true" />
            <span>Active checkout</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={`demo-item ${isWaiting ? 'is-active' : ''}`}
            onClick={() => choose('waiting')}
          >
            <Clock size={14} aria-hidden="true" />
            <span>Waiting state</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={`demo-item ${disconnected ? 'is-active' : ''}`}
            onClick={() => choose('disconnected')}
          >
            <WifiOff size={14} aria-hidden="true" />
            <span>{disconnected ? 'Reconnect link' : 'Disconnected'}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={`demo-item ${missingDeadline ? 'is-active' : ''}`}
            onClick={() => choose('missing_deadline')}
          >
            <CalendarOff size={14} aria-hidden="true" />
            <span>Missing deadline</span>
          </button>
          <div className="demo-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="demo-item demo-item--reset"
            onClick={() => choose('reset')}
          >
            <RotateCcw size={14} aria-hidden="true" />
            <span>Reset demo</span>
          </button>
        </div>
      )}
    </div>
  );
}
