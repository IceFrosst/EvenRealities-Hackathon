import { CHAINS, COPY, OnboardingModel, chainById, type SourceChoice } from './model.ts';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string, testId?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  if (testId) n.dataset.testid = testId;
  return n;
}

function radio(group: string, value: string, label: string, testId: string, checked: boolean, onPick: () => void): HTMLLabelElement {
  const l = el('label', 'ob-choice');
  const i = el('input');
  i.type = 'radio';
  i.name = group;
  i.value = value;
  i.checked = checked;
  i.dataset.testid = testId;
  i.addEventListener('change', onPick);
  l.append(i, el('span', undefined, label));
  return l;
}

/** Mounts the skippable two-step onboarding. Local, in-memory; performs no network or storage access. */
export function mountOnboarding(host: HTMLElement, model: OnboardingModel = new OnboardingModel()): void {
  host.classList.add('onboarding');
  host.dataset.testid = 'onboarding';
  host.setAttribute('aria-label', 'Two Cents setup');
  let errors: { chain?: string; address?: string } = {};
  let address = '';
  let focusAfter: string | null = null;
  /** True after the in-app Robinhood guide handoff; only changes guidance text. */
  let fromRobinhood = false;

  const render = (): void => {
    host.dataset.step = String(model.step);
    const kids: HTMLElement[] = [];
    if (model.step === 'done') {
      const done = el('div', 'ob-done', undefined, 'onboarding-done');
      done.append(el('h2', undefined, 'Setup complete'));
      const summary = el('p', 'notice', model.skipped ? COPY.skipped : 'Using demo data (synthetic) with on-device explanations. No AI account is connected.', 'onboarding-summary');
      summary.tabIndex = -1;
      done.append(summary);
      if (!model.skipped && model.source !== 'demo') {
        const chain = chainById(model.chain);
        const text =
          model.source === 'wallet'
            ? `Wallet draft: ${chain?.label ?? 'no chain'}, address held in memory only, not read.`
            : model.source === 'robinhood'
              ? 'Robinhood guide viewed. Not connected.'
              : 'ether.fi guide viewed. Not connected.';
        done.append(el('p', 'meta', text, 'onboarding-draft'));
      }
      const row = el('div', 'row');
      const edit = el('button', undefined, 'Edit setup', 'onboarding-edit');
      edit.type = 'button';
      edit.addEventListener('click', () => {
        model.reset();
        focusAfter = 'onboarding-heading';
        render();
      });
      row.append(edit);
      done.append(row);
      kids.push(done);
    } else {
      const head = el('div', 'ob-head');
      const title = el('div', 'ob-title');
      const h = el('h2', undefined, model.step === 1 ? 'Step 1 of 2 · Money source' : 'Step 2 of 2 · AI', 'onboarding-heading');
      h.tabIndex = -1;
      // Visual progress only; the heading already says which step this is.
      const steps = el('div', 'ob-steps');
      steps.setAttribute('aria-hidden', 'true');
      for (const n of [1, 2]) {
        const s = el('span');
        s.dataset.on = String(n <= (model.step === 1 ? 1 : 2));
        steps.append(s);
      }
      title.append(h, el('p', 'ob-lede', 'Optional setup. Your choices stay in memory for this session only.'), steps);
      head.append(title);
      if (model.step === 1) {
        const skip = el('button', undefined, COPY.skip, 'onboarding-skip');
        skip.type = 'button';
        skip.addEventListener('click', () => {
          model.skip();
          address = '';
          errors = {};
          fromRobinhood = false;
          focusAfter = 'onboarding-summary';
          render();
        });
        head.append(skip);
      }
      kids.push(head);
      kids.push(model.step === 1 ? step1() : step2());
    }
    host.replaceChildren(...kids);
    if (focusAfter) {
      (host.querySelector(`[data-testid="${focusAfter}"]`) as HTMLElement | null)?.focus();
      focusAfter = null;
    }
  };

  const step1 = (): HTMLElement => {
    const f = el('form', 'ob-body', undefined, 'onboarding-form');
    f.noValidate = true;
    const advance = (): void => {
      errors = model.validateSource();
      if (model.next()) {
        focusAfter = 'onboarding-heading';
      } else {
        focusAfter = errors.chain ? 'chain-ethereum' : 'wallet-address';
      }
      render();
    };
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      advance();
    });
    const fs = el('fieldset');
    fs.append(el('legend', undefined, 'Choose a money source'));
    const pick = (s: SourceChoice) => (): void => {
      model.setSource(s);
      errors = {};
      fromRobinhood = false;
      focusAfter = `source-${s}`;
      render();
    };
    fs.append(radio('source', 'demo', COPY.demoLabel, 'source-demo', model.source === 'demo', pick('demo')));
    fs.append(radio('source', 'etherfi', COPY.etherfiLabel, 'source-etherfi', model.source === 'etherfi', pick('etherfi')));
    fs.append(radio('source', 'robinhood', COPY.robinhoodLabel, 'source-robinhood', model.source === 'robinhood', pick('robinhood')));
    fs.append(radio('source', 'wallet', COPY.walletLabel, 'source-wallet', model.source === 'wallet', pick('wallet')));
    f.append(fs);

    if (model.source === 'demo') f.append(el('p', 'notice', COPY.demoNote, 'demo-note'));
    if (model.source === 'etherfi') {
      const g = el('div', 'ob-panel', undefined, 'etherfi-guide');
      const ol = el('ol');
      for (const s of COPY.etherfiGuide) ol.append(el('li', undefined, s));
      g.append(ol, el('p', 'notice', COPY.etherfiStatus, 'etherfi-status'));
      f.append(g);
    }
    if (model.source === 'robinhood') {
      const g = el('div', 'ob-panel', undefined, 'robinhood-guide');
      const ol = el('ol');
      for (const s of COPY.robinhoodGuide) ol.append(el('li', undefined, s));
      const go = el('button', undefined, COPY.robinhoodToWallet, 'robinhood-to-wallet');
      go.type = 'button';
      go.addEventListener('click', () => {
        // In-app switch only: no link, no app launch, no network. The network stays unselected.
        model.setSource('wallet');
        errors = {};
        fromRobinhood = true;
        focusAfter = 'wallet-handoff';
        render();
      });
      g.append(ol, el('p', 'notice', COPY.robinhoodStatus, 'robinhood-status'), go);
      f.append(g);
    }
    if (model.source === 'wallet') {
      const w = el('div', 'ob-panel', undefined, 'wallet-draft');
      if (fromRobinhood) {
        const h = el('p', 'notice', COPY.robinhoodHandoff, 'wallet-handoff');
        h.tabIndex = -1;
        w.append(h);
      }
      w.append(el('p', 'notice', COPY.walletIntro));
      const cf = el('fieldset');
      cf.append(el('legend', undefined, 'Chain (required)'));
      for (const c of CHAINS) {
        cf.append(
          radio('chain', c.id, `${c.label} (${c.detail})`, `chain-${c.id}`, model.chain === c.id, () => {
            model.setChain(c.id);
            delete errors.chain;
            // Re-check only if the user already saw an address error, so guidance matches the new network.
            if (errors.address !== undefined) {
              const next = model.validateSource().address;
              if (next === undefined) delete errors.address;
              else errors.address = next;
            }
            focusAfter = `chain-${c.id}`;
            render();
          }),
        );
      }
      if (errors.chain) {
        const e = el('p', 'ob-error', errors.chain, 'chain-error');
        e.setAttribute('role', 'alert');
        cf.append(e);
      }
      w.append(cf);
      const lab = el('label', undefined, 'Public wallet address');
      lab.htmlFor = 'ob-address';
      const inp = el('input', undefined, undefined, 'wallet-address');
      inp.id = 'ob-address';
      inp.type = 'text';
      inp.value = address;
      inp.autocomplete = 'off';
      inp.spellcheck = false;
      inp.setAttribute('autocapitalize', 'none');
      const selected = chainById(model.chain);
      inp.setAttribute('placeholder', selected?.placeholder ?? '');
      inp.setAttribute('aria-describedby', 'ob-address-hint ob-address-err');
      if (errors.address) inp.setAttribute('aria-invalid', 'true');
      inp.addEventListener('input', () => {
        address = inp.value;
        model.setAddress(address);
      });
      const hint = el('p', 'meta', selected?.hint ?? COPY.chainHintNone, 'address-hint');
      hint.id = 'ob-address-hint';
      const err = el('p', 'ob-error', errors.address ?? '', 'address-error');
      err.id = 'ob-address-err';
      if (errors.address) err.setAttribute('role', 'alert');
      w.append(lab, inp, hint, err, el('p', 'notice', COPY.walletNotice, 'wallet-notice'));
      f.append(w);
    }
    const row = el('div', 'row');
    const next = el('button', 'primary', 'Next: AI', 'onboarding-next');
    next.type = 'submit';
    row.append(next);
    f.append(row);
    return f;
  };

  const step2 = (): HTMLElement => {
    const b = el('div', 'ob-body');
    const managed = el('div', 'ob-panel', undefined, 'plan-managed');
    managed.append(el('h3', undefined, COPY.managedPlan), el('p', 'notice', COPY.managedStatus, 'plan-managed-status'));
    const gpt = el('div', 'ob-panel', undefined, 'ai-chatgpt-panel');
    const gb = el('button', undefined, COPY.chatgptButton, 'ai-chatgpt');
    gb.type = 'button';
    gb.disabled = true;
    gpt.append(gb, el('p', 'notice', COPY.chatgptStatus, 'ai-chatgpt-status'));
    // Planned only: no sign-in, no key field, no billing. Disabled and inert like ChatGPT.
    const or = el('div', 'ob-panel', undefined, 'ai-openrouter-panel');
    const ob = el('button', undefined, COPY.openrouterButton, 'ai-openrouter');
    ob.type = 'button';
    ob.disabled = true;
    or.append(ob, el('p', 'notice', COPY.openrouterStatus, 'ai-openrouter-status'));
    const none = el('div', 'ob-panel');
    const nb = el('button', 'primary', COPY.noAiButton, 'ai-none');
    nb.type = 'button';
    nb.addEventListener('click', () => {
      model.continueWithoutAi();
      focusAfter = 'onboarding-summary';
      render();
    });
    none.append(nb, el('p', 'notice', COPY.noAiStatus));
    const row = el('div', 'row');
    const back = el('button', undefined, 'Back', 'onboarding-back');
    back.type = 'button';
    back.addEventListener('click', () => {
      model.back();
      focusAfter = 'onboarding-heading';
      render();
    });
    row.append(back);
    b.append(managed, gpt, or, none, row);
    return b;
  };

  render();
}
