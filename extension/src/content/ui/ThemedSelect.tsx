import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { getSelectMenuPosition, type SelectMenuPosition } from './selectMenuPosition.ts';

type Option = { value: string; label: string };

export function ThemedSelect({ label, leading, value, options, onChange }: {
  label: string;
  leading?: ReactNode;
  value: string;
  options: readonly Option[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<SelectMenuPosition | null>(null);
  const [active, setActive] = useState(0);
  const selected = options.findIndex(option => option.value === value);
  const open = position !== null;
  const close = (restoreFocus = false) => { setPosition(null); if (restoreFocus) trigger.current?.focus(); };
  const show = () => {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect || !options.length) return;
    setActive(Math.max(0, selected));
    setPosition(getSelectMenuPosition(rect, { width: window.innerWidth, height: window.innerHeight }, options.length));
  };
  useEffect(() => {
    if (!open) return;
    menu.current?.focus();
    const outside = (event: PointerEvent) => {
      const path = event.composedPath();
      if (!path.includes(trigger.current!) && !path.includes(menu.current!)) setPosition(null);
    };
    const onScroll = (event: Event) => { if (!event.composedPath().includes(menu.current!)) setPosition(null); };
    const onResize = () => setPosition(null);
    const root = trigger.current?.getRootNode();
    document.addEventListener('pointerdown', outside, true);
    root?.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => { document.removeEventListener('pointerdown', outside, true); root?.removeEventListener('scroll', onScroll, true); window.removeEventListener('resize', onResize); window.removeEventListener('scroll', onScroll, true); };
  }, [open]);
  useEffect(() => {
    if (!open || !menu.current) return;
    const item = menu.current.children[active] as HTMLElement | undefined;
    if (!item) return;
    if (item.offsetTop < menu.current.scrollTop) menu.current.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > menu.current.scrollTop + menu.current.clientHeight) menu.current.scrollTop = item.offsetTop + item.offsetHeight - menu.current.clientHeight;
  }, [active, open]);
  const choose = (index: number) => { const option = options[index]; close(true); if (option && option.value !== value) onChange(option.value); };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case 'ArrowDown': event.preventDefault(); setActive(i => (i + 1) % options.length); break;
      case 'ArrowUp': event.preventDefault(); setActive(i => (i + options.length - 1) % options.length); break;
      case 'Home': event.preventDefault(); setActive(0); break;
      case 'End': event.preventDefault(); setActive(options.length - 1); break;
      case 'Enter': case ' ': event.preventDefault(); choose(active); break;
      case 'Escape': event.preventDefault(); event.stopPropagation(); close(true); break;
      case 'Tab': close(true); break;
    }
  };
  const root = trigger.current?.getRootNode();
  const container = root instanceof ShadowRoot ? root : document.body;
  return <>
    <button ref={trigger} type="button" className="anima-select-trigger anima-settings-line" aria-label={`${label}: ${options[selected]?.label ?? value}`} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => open ? close() : show()} onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!open) show(); } }}>
      {leading ?? <span className="anima-settings-label">{label}</span>}
      <span className="anima-select-value"><span>{options[selected]?.label ?? value}</span><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span>
    </button>
    {position && createPortal(<div id={id} ref={menu} className="anima-select-menu" style={position} role="listbox" aria-label={label} aria-activedescendant={`${id}-${active}`} tabIndex={-1} onKeyDown={onKey}>
      {options.map((option, i) => <div key={option.value} id={`${id}-${i}`} role="option" aria-selected={option.value === value} className={`anima-select-option${i === active ? ' focused' : ''}`} onPointerMove={() => setActive(i)} onClick={() => choose(i)}><span>{option.label}</span>{option.value === value && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>}</div>)}
    </div>, container)}
  </>;
}
