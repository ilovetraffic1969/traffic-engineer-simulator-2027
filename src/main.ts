import { STATUS, TITLE } from './placeholder';

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('Missing #app element');

const heading = document.createElement('h1');
heading.textContent = TITLE;
const status = document.createElement('p');
status.textContent = STATUS;
app.append(heading, status);
