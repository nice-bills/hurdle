async (_el, a) => {
  const [needle, offset, mode] = a;
  const el = [...document.querySelectorAll('strong, p, li, h2')].find(e => e.textContent.trim().startsWith(needle));
  if (!el) return 'NOTFOUND';
  const box = el.tagName === 'STRONG' ? el.closest('p,li') : el;
  if (mode === 'jump') { window.scrollTo(0, Math.max(0, box.getBoundingClientRect().top + scrollY - offset)); return 'jumped'; }
  box.style.transition = 'background-color 900ms ease, box-shadow 900ms ease';
  box.style.borderRadius = '6px';
  box.style.backgroundColor = 'rgba(255, 196, 0, 0.20)';
  box.style.boxShadow = '0 0 0 8px rgba(255, 196, 0, 0.20)';
  return 'lit';
}
