#include <reanimated/LayoutAnimations/LayoutRequestRates.h>

#include <iostream>
#include <string>

using reanimated::LayoutRequestRates;

int main(int argc, char **argv) {
  constexpr facebook::react::Tag tag = 1;
  LayoutRequestRates rates;
  for (int i = 1; i < argc; i++) {
    const auto route = rates.record(tag, std::stod(argv[i]));
    std::cout << (route == LayoutRequestRates::Route::Native ? "native" : "frame-driven") << '\n';
  }
  return 0;
}
