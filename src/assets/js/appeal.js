/* Pause Break: the ban appeal form (/appeals/).
   Nothing here talks to a server and nothing is saved. The form writes the appeal as an email in
   your own mail app (a mailto: link), or copies it so you can paste it anywhere. The address is
   put together here so it is not sitting in the page for scrapers. */
(() => {
  'use strict';

  const form = document.getElementById('appeal');
  if (!form) return;

  const TO = ['support', 'bigdaddydatacenter.com'].join('@');
  const $ = (sel) => form.querySelector(sel);
  const status = $('[data-status]');
  const copybox = $('[data-copybox]');
  const copyBtn = $('[data-copy]');
  const mod = $('#ap-mod');
  const modField = $('#ap-mod-field');
  const modNote = $('#ap-modnote');
  const announcer = document.getElementById('announce');

  for (const el of form.querySelectorAll('[data-mail-to]')) el.textContent = TO;

  function syncMod() {
    modField.hidden = !mod.checked;
    modNote.required = mod.checked;
  }
  mod.addEventListener('change', syncMod);
  syncMod();

  // shown on the page, and read out once for screen readers
  function say(text) {
    status.textContent = text;
    if (!announcer) return;
    announcer.textContent = '';
    setTimeout(() => { announcer.textContent = text; }, 60);
  }

  // "required" lets a field full of spaces through, so check the trimmed value too
  function check() {
    for (const el of form.querySelectorAll('input[required], textarea[required]')) {
      el.setCustomValidity(el.value.trim() ? '' : 'Please fill this in.');
    }
    return form.reportValidity();
  }
  form.addEventListener('input', (ev) => {
    if (ev.target.setCustomValidity) ev.target.setCustomValidity('');
  });

  const clean = (v) => String(v || '').replace(/\r\n?/g, '\n').trim();
  const oneLine = (v) => clean(v).replace(/\s+/g, ' ');

  function appeal() {
    const where = form.elements.where.selectedOptions[0];
    const user = oneLine(form.elements.user.value);
    const when = oneLine(form.elements.when.value);
    const note = mod.checked ? clean(modNote.value) : '';
    const lines = [
      'BAN APPEAL · PAUSE BREAK',
      '',
      `Where: ${oneLine(where.textContent)}`,
      `Username: ${user}`,
      `When: ${when || 'Not sure'}`,
      '',
      'What happened:',
      clean(form.elements.what.value),
      '',
      'Why lift it:',
      clean(form.elements.why.value),
    ];
    if (note) lines.push('', 'About the bot or a VIP:', note);
    lines.push('', `Written with the appeal form at ${location.href.split(/[?#]/)[0]}`);
    return {
      subject: `Ban appeal: ${user} (${where.dataset.short || oneLine(where.textContent)})`,
      body: lines.join('\n'),
    };
  }

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (!check()) return;
    const { subject, body } = appeal();
    const url = `mailto:${TO}?subject=${encodeURIComponent(subject)}` +
      `&body=${encodeURIComponent(body.replace(/\n/g, '\r\n'))}`;
    say(`Your mail app should open with the appeal filled in, addressed to ${TO}. ` +
      'Check it and press Send. Nothing opened? Press Copy the appeal and paste it into a new email.');
    window.location.href = url;
  });

  copyBtn.addEventListener('click', async () => {
    if (!check()) return;
    const { subject, body } = appeal();
    const text = `To: ${TO}\nSubject: ${subject}\n\n${body}`;
    try {
      await navigator.clipboard.writeText(text);
      copybox.hidden = true;
      say(`Copied. Paste it into a new email to ${TO}, and send it from an address you check.`);
    } catch (err) {
      copybox.value = text;
      copybox.hidden = false;
      copybox.focus();
      copybox.select();
      say(`Your browser would not let us copy. The appeal is in the box below: copy it all and email it to ${TO}.`);
    }
  });
})();
