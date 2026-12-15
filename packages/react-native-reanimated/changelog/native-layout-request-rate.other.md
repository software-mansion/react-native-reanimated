A view with 5 or more layout requests in 250 ms plays its layout changes on the animation loop, not 20 in a second as before, so a layout change in each frame stops the native starts sooner.
