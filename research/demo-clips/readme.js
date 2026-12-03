(() => {
  document.documentElement.style.zoom = "1";
  const a = document.querySelector('article.markdown-body');
  const w = document.createElement('div');
  w.style.cssText = 'max-width:980px;margin:0 auto;padding:48px 40px 400px;font-size:22px;';
  w.appendChild(a.cloneNode(true));
  document.body.innerHTML = ''; document.body.appendChild(w);
  document.body.style.background = getComputedStyle(document.documentElement).getPropertyValue('--bgColor-default') || '#0d1117';
  w.querySelectorAll('.markdown-body').forEach(e => e.style.fontSize = '22px');
  return true;
})()
