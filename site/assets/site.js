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
    await navigator.clipboard.writeText(document.getElementById('code').textContent);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Copy failed';
  }
  setTimeout(() => { button.textContent = 'Copy code'; }, 1500);
});

const more = document.getElementById('more');
more?.addEventListener('click', () => { more.parentElement.classList.remove('peek'); more.remove(); });
