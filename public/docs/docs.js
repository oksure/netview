// Copy buttons for code blocks; no data leaves the page.
for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const text = document.getElementById(button.dataset.copy)?.innerText ?? '';
    try { await navigator.clipboard.writeText(text); button.textContent = '복사됨'; }
    catch { button.textContent = '직접 선택해 복사하세요'; }
    setTimeout(() => { button.textContent = '복사'; }, 2000);
  });
}
