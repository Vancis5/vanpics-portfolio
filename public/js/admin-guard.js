(function () {
  const token = localStorage.getItem('vanpics_admin_token') || sessionStorage.getItem('vanpics_admin_token');
  if (!token) {
    window.location.replace('login.html');
  } else if (sessionStorage.getItem('vanpics_auth_curtain')) {
    document.documentElement.classList.add('has-auth-curtain');
  }
})();
