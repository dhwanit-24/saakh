import { useEffect, useRef, useState, type ReactNode } from 'react';

export type Section = { id: string; name: string; body: ReactNode; meta?: ReactNode };

// PC settings pages: the section names as one list on the left that marks the section in view
// (owner's rule). A reading line slides from the top of the window to the bottom as the page
// scrolls, so every section gets marked even on a page too short to bring the last ones to the top.
export function SectionList({ sections }: { sections: Section[] }) {
  const [current, setCurrent] = useState(0);
  const pinned = useRef(-1);

  useEffect(() => {
    const spy = () => {
      if (pinned.current >= 0) return setCurrent(pinned.current);
      const room = document.documentElement.scrollHeight - innerHeight;
      const line = 120 + (room > 0 ? scrollY / room : 0) * (innerHeight - 120);
      let i = 0;
      sections.forEach((s, k) => {
        const el = document.getElementById(s.id);
        if (el && el.getBoundingClientRect().top <= line) i = k;
      });
      setCurrent(i);
    };
    const unpin = () => { pinned.current = -1; };
    addEventListener('scroll', spy, { passive: true });
    ['wheel', 'touchstart', 'keydown'].forEach(t => addEventListener(t, unpin, { passive: true }));
    spy();
    return () => {
      removeEventListener('scroll', spy);
      ['wheel', 'touchstart', 'keydown'].forEach(t => removeEventListener(t, unpin));
    };
  }, [sections]);

  return (
    <div className="settings">
      <nav className="toc" aria-label="Sections">
        {sections.map((s, k) => (
          <a key={s.id} href={`#${s.id}`} aria-current={k === current ? 'true' : undefined}
             onClick={() => { pinned.current = k; setCurrent(k); }}>{s.name}</a>
        ))}
      </nav>
      <div className="settings-body">
        {sections.map(s => (
          <section key={s.id} className="set" id={s.id} aria-labelledby={`${s.id}-h`}>
            <div className="section-h"><h2 id={`${s.id}-h`}>{s.name}</h2>{s.meta && <span className="sub num">{s.meta}</span>}</div>
            {s.body}
          </section>
        ))}
      </div>
    </div>
  );
}
