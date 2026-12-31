'use strict';
// The home's rail: its cards off to the side are a block of openvibe-shared's fold (server/views.js rail()). The fold
// opens it on Tab, Ctrl+F, print or 10 s still, but not when it comes near: off to the side, it is never in the rail's view.
// The rail is as tall as its tallest card, and that card may be one of the folded, so this opens the block while the rail
// is still a quarter of a screen away, where nothing the reader sees moves as it grows (a reader who touched or waited
// beside it saw the section below jump). The load is still folded: on a phone the rail is further below the first screen.
(function () {
    var more = document.querySelector('.dir-rail-more');
    if (!more || !window.OVFold) return;
    // A link to a piece of text (#:~:text=…, which location.hash does not show, so the fold folds) is a link into the
    // page, as an #anchor: nothing stays folded, or the browser cannot find the text.
    try {
        var nav = performance.getEntriesByType('navigation')[0];
        if (nav && /#.*:~:/.test(nav.name)) { window.OVFold.openAll(); return; }
    } catch (e) { /* as any visit */ }
    if (!window.OVFold.isOpen(more) && window.IntersectionObserver) {
        var io = new IntersectionObserver(function (entries) {
            if (!entries.some(function (e) { return e.isIntersecting; })) return;
            io.disconnect();
            window.OVFold.open(more);
        }, { rootMargin: '25% 0px' });
        io.observe(more.parentElement);
    }
})();
