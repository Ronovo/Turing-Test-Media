for (const link of document.querySelectorAll('[data-random]')) {
  link.addEventListener('click', async (e) => {
    e.preventDefault();
    let target = link.href;
    try {
      const pieces = await (await fetch('/pieces.json')).json();
      if (pieces.length) target = pieces[Math.floor(Math.random() * pieces.length)];
    } catch {}
    location.href = target;
  });
}

document.getElementById('copy')?.addEventListener('click', async (e) => {
  const button = e.currentTarget;
  try {
    const code = document.getElementById('code');
    // Browsers only provide navigator.clipboard on HTTPS and localhost.
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(code.textContent);
    } else {
      const selection = getSelection();
      selection.selectAllChildren(code);
      const copied = document.execCommand('copy');
      selection.removeAllRanges();
      if (!copied) throw new Error('copy refused');
    }
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Copy failed';
  }
  setTimeout(() => { button.textContent = 'Copy code'; }, 1500);
});

const more = document.getElementById('more');
more?.addEventListener('click', () => { more.parentElement.classList.remove('peek'); more.remove(); });
