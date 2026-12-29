// An isolated-world content script on every page: window.orivon does not exist in its world.
document.documentElement.setAttribute('data-codes-isolated', typeof window.orivon)
