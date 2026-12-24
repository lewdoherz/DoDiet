export function household({$,modal,esc,icon,api,openModal,submitForm,errorArea,showError}) {
  const confirm='<label>Confirm password<input name="confirm" type="password" autocomplete="new-password" required></label>';
  function login(app,logo,mode,enter) {
    const code=['recover','activate'].includes(mode),setup=mode==='setup',fresh=code||setup;
    const action={login:'Sign in',activate:'Activate account',recover:'Reset password',setup:'Create diary'}[mode];
    app.innerHTML=`<main class="login"><section class="card">
      ${logo}<h1>${code?action:setup?'Set up your diary':'Welcome back'}</h1>
      <p>${code?'Enter your username and private one-time code. Choose a new password.':setup?
        'Choose a password for your private diary on this computer.':'Sign in to your private food diary.'}</p>
      <form>${setup?'':`<label>Username<input name="username" autocomplete="username" autocapitalize="none" maxlength="32" ${code?'required':'placeholder="owner"'}></label>`}
      ${code?'<label>One-time code<input name="code" type="password" autocomplete="off" required></label>':''}
      <label>${code?'New password':'Password'}<span class="password"><input type="password" required maxlength="256"
        ${fresh?'minlength="12" autocomplete="new-password" placeholder="At least 12 characters"':'autocomplete="current-password"'} name="password">
      <button type="button" aria-label="Show password">${icon('eye')}</button></span></label>
      ${fresh?confirm:''}${errorArea}<button class="primary wide">${action} ${icon('arrow-right',18)}</button></form>
      ${setup?'':`<div class="login-links">${code?'<button data-mode="login">Back to sign in</button>':
        '<button data-mode="activate">Use invitation</button><button data-mode="recover">Use recovery code</button>'}</div>`}
      <small>${icon('lock-keyhole',14)} ${mode==='login'?'Original diary? Leave username blank.':'Private, invite-only access'}</small>
    </section></main>`;
    app.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>login(app,logo,b.dataset.mode,enter));
    const form=$('form',app),pass=form.elements.password,toggle=$('.password button',form);
    toggle.onclick=()=>{
      const reveal=pass.type==='password';
      pass.type=reveal?'text':'password';
      toggle.innerHTML=icon(reveal?'eye-off':'eye');
      toggle.setAttribute('aria-label',reveal?'Hide password':'Show password');
    };
    submitForm(form,async fields=>{
      if(fresh && pass.value!==fields.get('confirm')) throw new Error('The passwords don’t match.');
      const result=await api(mode,'POST',{username:fields.get('username')?.trim()||undefined,
        password:pass.value,code:fields.get('code')});
      enter(result);
      if(result.recovery) recovery(result.recovery);
    });
  }
  function oneTime(title,info,code,done=()=>modal.close()) {
    openModal(title,`<div class="private-code"><p>${info}</p><code>${esc(code)}</code>
      <small>Shown once. Save securely before closing.</small><button class="primary wide">Done</button></div>`);
    $('.private-code button',modal).onclick=done;
  }
  const recovery=code=>oneTime('Save your recovery code',
    'Keep this private in a password manager. Use it once with your username to set a new password. Your previous code has expired.',code);
  function password(change) {
    openModal('Password &amp; recovery',`<form>
      <p>Updating your password creates a new recovery code and signs out your other devices.</p>
      <label>Current password<input type="password" autocomplete="current-password" name="current" required></label>
      <label>New password<input type="password" autocomplete="new-password" name="password" minlength="12" maxlength="256" required placeholder="At least 12 characters"></label>
      ${confirm}${errorArea}<button class="primary">Update password</button></form>`);
    submitForm($('form',modal),async fields=>{
      if(fields.get('password')!==fields.get('confirm')) throw new Error('The passwords don’t match.');
      const result=await api('password','POST',{password:fields.get('password'),current:fields.get('current')});
      change(result);
      recovery(result.recovery);
    });
  }
  async function manage() {
    openModal('Family accounts',`<form><p>Each person has a separate diary. Only they can access it here. Pausing signs them out and keeps their data.</p>
      <label>New username<input name="username" autocapitalize="none" minlength="3" maxlength="32" required placeholder="e.g. sam"></label>
      ${errorArea}<button class="primary">Create invitation</button><div class="people">Loading…</div></form>`);
    const form=$('form',modal),list=$('.people',form);
    async function update(username,revision,action) {
      const result=await api('family','POST',{username,revision,action});
      if(!form.isConnected) return;
      if(result.code) oneTime('Invitation for '+esc(result.username),
        'Give this code directly to the invited person. They have 24 hours to choose Use invitation and enter their username and code.',result.code,manage);
      else await manage();
    }
    submitForm(form,fields=>update(fields.get('username'),0,'invite'));
    try {
      const rows=await api('family');
      list.innerHTML=rows.map(({username,status},i)=>`<div>
        <span class="plan-name"><b>${esc(username)}</b><small>${status}</small></span>
        ${(status==='Paused'?['Resume']:status==='Active'?['Pause']:['Reissue','Cancel']).map(label=>
          `<button type="button" data-index="${i}" class="outline">${label}</button>`).join('')}</div>`).join('')||
          '<small>No other accounts yet.</small>';
      list.querySelectorAll('button').forEach(b=>b.onclick=async()=>{
        const {username,revision}=rows[b.dataset.index];
        b.disabled=true;
        try {await update(username,revision,b.textContent==='Reissue'?'invite':b.textContent.toLowerCase());}
        catch(e){showError(e,form);b.disabled=false;}
      });
    } catch(e){list.textContent=e.message;}
  }
  return {manage,login,password};
}
