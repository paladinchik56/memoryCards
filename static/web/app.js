// Small behaviours of the website: formulas, the study card, selection, dialogs.
(function () {
    'use strict';

    // Formulas: $$…$$ and \[…\] (block), \(…\) (inline). A single $ is NOT a
    // formula, so shell cards like "$HOME" stay as they are.
    function renderMath(root) {
        if (!window.renderMathInElement) return;
        window.renderMathInElement(root, {
            delimiters: [
                { left: '$$', right: '$$', display: true },
                { left: '\\[', right: '\\]', display: true },
                { left: '\\(', right: '\\)', display: false },
            ],
            throwOnError: false,
            ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option'],
        });
    }
    renderMath(document.body);

    // Study card: click / Space / ↑ to flip. Once it has been turned over (even if turned back):
    // → or swipe right = right, ← or swipe left = wrong, ↓ = remove from the blitz.
    const card = document.getElementById('flashcard');
    if (card) {
        const right = document.getElementById('right-form');
        const wrong = document.getElementById('wrong-form');
        const remove = document.getElementById('remove-form');
        const stampR = card.querySelector('.stamp.right');
        const stampW = card.querySelector('.stamp.wrong');
        let sent = false, revealed = false;
        const flip = () => {
            card.classList.toggle('flipped');
            if (!revealed) { revealed = true; document.querySelectorAll('.fog').forEach((el) => el.classList.remove('fogged')); }
        };
        const fly = (transform, form) => {
            if (sent || !revealed || !form) return;
            sent = true;
            card.style.transition = 'transform .18s ease';
            card.style.transform = transform;
            setTimeout(() => form.submit(), 160);
        };
        const send = (ok) => fly(`translateX(${ok ? 140 : -140}%) rotate(${ok ? 12 : -12}deg)`, ok ? right : wrong);
        const drop = () => fly('translateY(120%)', remove);

        let startX = null, dx = 0, dragged = false;
        card.addEventListener('pointerdown', (e) => {
            if (!revealed) return;
            startX = e.clientX; dx = 0; dragged = false;
        });
        window.addEventListener('pointermove', (e) => {
            if (startX === null) return;
            dx = e.clientX - startX;
            if (Math.abs(dx) > 6) dragged = true;
            card.style.transform = `translateX(${dx}px) rotate(${dx / 25}deg)`;
            if (stampR) stampR.style.opacity = Math.max(0, Math.min(1, dx / 110));
            if (stampW) stampW.style.opacity = Math.max(0, Math.min(1, -dx / 110));
        });
        window.addEventListener('pointerup', () => {
            if (startX === null) return;
            startX = null;
            if (Math.abs(dx) > 110) return send(dx > 0);
            card.style.transform = '';
            if (stampR) stampR.style.opacity = 0;
            if (stampW) stampW.style.opacity = 0;
        });
        card.addEventListener('click', () => { if (!dragged) flip(); dragged = false; });

        document.addEventListener('keydown', (e) => {
            const tag = e.target.tagName;
            if (e.altKey || e.ctrlKey || e.metaKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
            if (document.querySelector('details.filter[open], details.theme[open]')) return;
            if (e.key === 'ArrowRight') { e.preventDefault(); send(true); }
            else if (e.key === 'ArrowLeft') { e.preventDefault(); send(false); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); drop(); }
            else if ([' ', 'Enter', 'ArrowUp'].includes(e.key) && tag !== 'BUTTON' && tag !== 'A' && tag !== 'SUMMARY') {
                e.preventDefault(); flip();
            }
        });
    }

    // Blitz filter: close on a click outside it or on Escape.
    const filter = document.querySelector('details.filter');
    if (filter) {
        document.addEventListener('click', (e) => { if (filter.open && !filter.contains(e.target)) filter.open = false; });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') filter.open = false; });
    }

    // Clickable table rows.
    document.querySelectorAll('tr[data-href]').forEach((tr) => {
        tr.addEventListener('click', () => { window.location = tr.dataset.href; });
    });

    // "Select all" in deck editing.
    document.querySelectorAll('[data-select-all]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const boxes = document.querySelectorAll(btn.dataset.selectAll);
            const all = Array.from(boxes).every((b) => b.checked);
            boxes.forEach((b) => { b.checked = !all; });
        });
    });

    // Skip/reset dialog: "apply to all" mirrors one choice onto every card.
    const applyAll = document.getElementById('apply-all');
    if (applyAll) {
        document.querySelectorAll('.conflict input[type=radio]').forEach((r) => {
            r.addEventListener('change', () => {
                if (!applyAll.checked) return;
                document.querySelectorAll(`.conflict input[type=radio][value="${r.value}"]`).forEach((o) => { o.checked = true; });
            });
        });
    }

    // Copy share link.
    document.querySelectorAll('[data-copy]').forEach((btn) => {
        btn.addEventListener('click', () => {
            navigator.clipboard.writeText(document.querySelector(btn.dataset.copy).textContent.trim())
                .then(() => { btn.textContent = '✓'; });
        });
    });

    // Confirm before destructive submits.
    document.querySelectorAll('[data-confirm]').forEach((el) => {
        el.addEventListener('click', (e) => { if (!window.confirm(el.dataset.confirm)) e.preventDefault(); });
    });

    // Picture editor (add / edit card): choose, paste or drop a picture, then drag
    // over the labels to mark the areas hidden on the question. Click a box to delete it.
    document.querySelectorAll('[data-pic-editor]').forEach((ed) => {
        const file = ed.querySelector('input[type=file]');
        const fixed = !file; // import review: the picture is given, only the boxes are edited
        const masksInput = ed.querySelector('input[name=masks]');
        const op = ed.querySelector('input[name=image_op]');
        const add = ed.querySelector('.pic-add');
        const box = ed.querySelector('.pic-box');
        const pic = ed.querySelector('.pic.edit');
        const img = pic.querySelector('img');
        const err = ed.querySelector('[data-pic-error]');
        let masks = [];
        try { masks = JSON.parse(masksInput.value || '[]'); } catch (e) {}
        const pct = (v) => (v * 100).toFixed(2) + '%';
        const place = (el, m) => { el.style.left = pct(m[0]); el.style.top = pct(m[1]); el.style.width = pct(m[2]); el.style.height = pct(m[3]); };
        let drawn = false;
        const draw = () => {
            pic.querySelectorAll('.mask').forEach((el) => el.remove());
            masks.forEach((m, i) => {
                const el = document.createElement('span');
                el.className = 'mask';
                place(el, m);
                el.addEventListener('pointerdown', (e) => { e.stopPropagation(); masks.splice(i, 1); draw(); });
                pic.appendChild(el);
            });
            masksInput.value = JSON.stringify(masks);
            if (drawn) masksInput.dispatchEvent(new Event('change', { bubbles: true }));
            drawn = true;
        };
        ed.querySelector('[data-clear]').addEventListener('click', () => { masks = []; draw(); });
        if (!fixed) {
            const show = (on) => { box.hidden = !on; add.hidden = on; };
            const use = (f) => {
                if (!f || !/^image\/(png|jpeg|webp|gif)$/.test(f.type) || f.size > 8 * 1024 * 1024) { err.hidden = false; return; }
                err.hidden = true;
                const dt = new DataTransfer(); dt.items.add(f); file.files = dt.files;
                img.src = URL.createObjectURL(f);
                op.value = 'keep'; masks = []; draw(); show(true);
            };
            ed.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => file.click()));
            file.addEventListener('change', () => use(file.files[0]));
            ed.querySelector('[data-remove]').addEventListener('click', () => {
                file.value = ''; img.removeAttribute('src'); op.value = 'remove'; masks = []; draw(); show(false);
            });
            document.addEventListener('paste', (e) => {
                const item = [...(e.clipboardData || {}).items || []].find((i) => i.type.startsWith('image/'));
                if (item) { e.preventDefault(); use(item.getAsFile()); }
            });
            add.addEventListener('dragover', (e) => { e.preventDefault(); add.classList.add('drag'); });
            add.addEventListener('dragleave', () => add.classList.remove('drag'));
            add.addEventListener('drop', (e) => { e.preventDefault(); add.classList.remove('drag'); use(e.dataTransfer.files[0]); });
        }
        let start = null, live = null;
        const at = (e) => {
            const r = img.getBoundingClientRect();
            return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
        };
        const rect = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
        pic.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            start = at(e);
            live = document.createElement('span');
            live.className = 'mask drawing';
            place(live, [start[0], start[1], 0, 0]);
            pic.appendChild(live);
            pic.setPointerCapture(e.pointerId);
        });
        pic.addEventListener('pointermove', (e) => { if (start) place(live, rect(start, at(e))); });
        pic.addEventListener('pointerup', (e) => {
            if (!start) return;
            const m = rect(start, at(e));
            start = null; live.remove(); live = null;
            if (m[2] > 0.01 && m[3] > 0.01) masks.push(m.map((v) => Math.round(v * 10000) / 10000));
            draw();
        });
        draw();
    });

    // AI import (importer/): drop zone, progress polling, review page autosave.
    const csrf = () => (document.querySelector('[name=csrfmiddlewaretoken]') || {}).value || '';
    const post = (url, data) => {
        const body = new FormData();
        Object.entries(data).forEach(([k, v]) => body.append(k, v));
        body.append('csrfmiddlewaretoken', csrf());
        return fetch(url, { method: 'POST', body, credentials: 'same-origin' }).then((r) => r.json());
    };
    document.querySelectorAll('[data-drop]').forEach((drop) => {
        const input = drop.querySelector('input[type=file]');
        const label = drop.querySelector('[data-drop-label]');
        const showNames = () => { if (input.files.length) label.textContent = [...input.files].map((f) => f.name).join(', '); };
        input.addEventListener('change', showNames);
        drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
        drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('drag'); input.files = e.dataTransfer.files; showNames(); });
    });
    const poll = document.querySelector('[data-poll]');
    if (poll) {
        const text = poll.querySelector('[data-progress]');
        const bar = poll.querySelector('[data-bar]');
        const tick = () => fetch(poll.dataset.poll, { credentials: 'same-origin' }).then((r) => r.json()).then((s) => {
            if (s.status === 'done' || s.status === 'failed') return location.reload();
            if (s.total) {
                text.textContent = text.dataset.template.replace('{done}', s.done).replace('{total}', s.total).replace('{cards}', s.cards);
                bar.style.width = Math.max(3, Math.round(100 * s.done / s.total)) + '%';
            }
            setTimeout(tick, 2000);
        }).catch(() => setTimeout(tick, 4000));
        setTimeout(tick, 1500);
    }
    const addBtn = document.querySelector('[data-add-count]');
    const setCount = (n) => { if (addBtn) { addBtn.textContent = addBtn.dataset.template.replace(/\{\w+\}/, n); addBtn.disabled = !n; } };
    document.querySelectorAll('.imp-row').forEach((row) => {
        row.addEventListener('click', (e) => { if (!e.target.closest('.imp-check')) location.href = row.dataset.href; });
        const check = row.querySelector('.imp-check');
        check.addEventListener('change', () => {
            row.classList.toggle('off', !check.checked);
            post(check.dataset.url, { selected: check.checked ? '1' : '0' }).then((r) => setCount(r.selected));
        });
    });
    document.querySelectorAll('[data-filter]').forEach((chip) => chip.addEventListener('click', () => {
        document.querySelectorAll('[data-filter]').forEach((c) => c.classList.toggle('on', c === chip));
        const f = chip.dataset.filter;
        document.querySelectorAll('.imp-row').forEach((row) => {
            row.hidden = !(f === 'all' || (f === 'dup' ? row.hasAttribute('data-dup') : row.dataset.kind === f));
        });
    }));
    // Scroll the clipped source preview so the highlighted quote is in view.
    document.querySelectorAll('[data-clip]').forEach((clip) => {
        const hl = clip.querySelector('.hl');
        const img = clip.querySelector('img');
        const go = () => { if (hl) clip.scrollTop = Math.max(0, hl.offsetTop - clip.clientHeight / 3); };
        if (img.complete) go(); else img.addEventListener('load', go);
    });
    const draftForm = document.querySelector('form[data-draft]');
    if (draftForm) {
        const saved = draftForm.querySelector('[data-saved]');
        const cur = document.querySelector('.imp-row.cur [data-q]');
        const timers = {};
        const save = (el) => post(draftForm.dataset.draft, { [el.name]: el.value }).then(() => {
            saved.hidden = false;
            if (el.name === 'question' && cur) cur.textContent = el.value;
        });
        draftForm.querySelectorAll('[data-autosave]').forEach((el) => {
            el.addEventListener('input', () => { clearTimeout(timers[el.name]); timers[el.name] = setTimeout(() => save(el), 600); });
            el.addEventListener('change', () => { clearTimeout(timers[el.name]); save(el); });
        });
        draftForm.addEventListener('submit', (e) => e.preventDefault());
    }
    document.querySelectorAll('form[data-busy]').forEach((f) => f.addEventListener('submit', (e) => {
        const b = e.submitter;
        if (b && b.value !== 'revert') { f.classList.add('busy'); b.textContent = f.dataset.busy; }
    }));
    document.querySelectorAll('select[data-new-topic]').forEach((sel) => {
        const name = sel.form.querySelector('.imp-new-name');
        const sync = () => { name.hidden = sel.value !== 'new'; };
        sel.addEventListener('change', sync);
        sync();
    });
    // ←/→ and ↑/↓ on the source viewer and the review list.
    if (document.querySelector('[data-key]')) {
        document.addEventListener('keydown', (e) => {
            if (e.altKey || e.ctrlKey || e.metaKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
            const link = document.querySelector(`[data-key="${e.key}"]`);
            if (link && link.href) { e.preventDefault(); location.href = link.href; }
        });
    }

    // Appearance: the theme button in the top-right corner of every page.
    const theme = document.querySelector('details.theme');
    if (theme) {
        const buttons = theme.querySelectorAll('[data-theme-choice]');
        const mark = (value) => buttons.forEach((b) => b.classList.toggle('on', b.dataset.themeChoice === value));
        let current = 'system';
        try { current = localStorage.getItem('appearance') || 'system'; } catch (e) {}
        mark(current);
        buttons.forEach((b) => b.addEventListener('click', () => {
            const value = b.dataset.themeChoice;
            try { localStorage.setItem('appearance', value); } catch (e) {}
            if (value === 'system') document.documentElement.removeAttribute('data-theme');
            else document.documentElement.setAttribute('data-theme', value);
            mark(value);
            theme.open = false;
        }));
        document.addEventListener('click', (e) => { if (theme.open && !theme.contains(e.target)) theme.open = false; });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') theme.open = false; });
    }

    // Submit a form when its select changes (language).
    document.querySelectorAll('select[data-autosubmit]').forEach((s) => {
        s.addEventListener('change', () => s.form.submit());
    });
})();
