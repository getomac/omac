// The app's two local pages. index.html: straight to the saved Core, or, on first launch, the form that takes its
// address or pairing link. unreachable.html (Capacitor's server.errorPath): the Core did not answer, try again or
// change the address.
import { STORAGE_KEY, readCoreAddress, savedCore } from './core-address.js';

const page = document.body.dataset.page;
const form = document.getElementById('address');
const field = document.getElementById('core');
const problem = document.getElementById('problem');
const MESSAGES = {
  empty: 'Indique l’adresse du Core ou colle le lien d’appairage.',
  invalid: 'Cette adresse ne se lit pas. Exemple : https://omac-core.example.ts.net:8443',
  insecure: 'Le Core se joint en https seulement.',
};

const go = (url) => location.replace(url);
const showForm = () => {
  document.body.classList.add('editing');
  field.value = savedCore(localStorage);
  field.focus();
};

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const address = readCoreAddress(field.value);
  if (address.error) {
    problem.textContent = MESSAGES[address.error];
    return;
  }
  localStorage.setItem(STORAGE_KEY, address.origin);
  go(address.open);
});

if (page === 'unreachable') {
  document.getElementById('where').textContent = savedCore(localStorage);
  document.getElementById('retry').addEventListener('click', () => go(`${savedCore(localStorage)}/`));
  document.getElementById('change').addEventListener('click', showForm);
} else if (localStorage.getItem(STORAGE_KEY)) {
  go(`${savedCore(localStorage)}/`);
} else {
  showForm();
}
