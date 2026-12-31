'use strict';
// The home's rail: its cards off to the side are a block of openvibe-shared's fold (server/views.js rail()). The fold
// opens it when it comes near on the screen, on Tab, Ctrl+F, print or 10 s still; this opens it as soon as the reader
// reaches for the rail (a touch, a press, a wheel, or the rail scrolling at all), before the first card moves, so a
// swipe never meets an empty place.
(function () {
    var more = document.querySelector('.dir-rail-more');
    if (!more || !window.OVFold) return;
    var rail = more.parentElement, EVENTS = ['touchstart', 'pointerdown', 'wheel', 'scroll'];
    function open() {
        EVENTS.forEach(function (e) { rail.removeEventListener(e, open, true); });
        window.OVFold.open(more);
    }
    EVENTS.forEach(function (e) { rail.addEventListener(e, open, { passive: true, capture: true }); });
})();
