#pragma once

#include <reanimated/CSS/common/values/CSSValue.h>

#include <string>

namespace reanimated::css {

struct CSSURLImage : public CSSSimpleValue<CSSURLImage> {
  std::string uri;

  CSSURLImage() = default;
  explicit CSSURLImage(jsi::Runtime &rt, const jsi::Value &jsiValue);
  explicit CSSURLImage(const folly::dynamic &value);

  static bool canConstruct(jsi::Runtime &rt, const jsi::Value &jsiValue);
  static bool canConstruct(const folly::dynamic &value);

  folly::dynamic toDynamic() const override;
  std::string toString() const override;
  CSSURLImage interpolate(double progress, const CSSURLImage &to) const override;
  bool canInterpolateTo(const CSSURLImage &to) const override;

  bool operator==(const CSSURLImage &other) const;

#ifndef NDEBUG
  friend std::ostream &operator<<(std::ostream &os, const CSSURLImage &urlImage);
#endif // NDEBUG
};

} // namespace reanimated::css
