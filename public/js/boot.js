// Runs before the page paints: marks that scripts are on, so reveal-on-scroll content can start hidden without
// ever hiding anything from a visitor whose browser runs no scripts.
document.documentElement.classList.add('ax-js');
