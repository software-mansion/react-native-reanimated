#include <reanimated/CSS/common/values/CSSURLImage.h>

#include <jsi/JSIDynamic.h>

#include <string>

namespace reanimated::css {

CSSURLImage::CSSURLImage(jsi::Runtime &rt, const jsi::Value &jsiValue)
    : CSSURLImage(jsi::dynamicFromValue(rt, jsiValue)) {}

CSSURLImage::CSSURLImage(const folly::dynamic &value) : uri(value["uri"].asString()) {}

bool CSSURLImage::canConstruct(jsi::Runtime &rt, const jsi::Value &jsiValue) {
  return jsiValue.isObject() && canConstruct(jsi::dynamicFromValue(rt, jsiValue));
}

bool CSSURLImage::canConstruct(const folly::dynamic &value) {
  if (!value.isObject()) {
    return false;
  }
  const auto type = value.get_ptr("type");
  const auto uri = value.get_ptr("uri");
  return type != nullptr && type->isString() && type->asString() == "url" && uri != nullptr && uri->isString();
}

folly::dynamic CSSURLImage::toDynamic() const {
  return folly::dynamic::object("type", "url")("uri", uri);
}

std::string CSSURLImage::toString() const {
  return "url(" + uri + ")";
}

CSSURLImage CSSURLImage::interpolate(double progress, const CSSURLImage &to) const {
  return progress < 0.5 ? *this : to;
}

bool CSSURLImage::canInterpolateTo(const CSSURLImage & /*to*/) const {
  return false;
}

bool CSSURLImage::operator==(const CSSURLImage &other) const {
  return uri == other.uri;
}

#ifndef NDEBUG

std::ostream &operator<<(std::ostream &os, const CSSURLImage &urlImage) {
  os << "CSSURLImage(" << urlImage.toString() << ")";
  return os;
}

#endif // NDEBUG

} // namespace reanimated::css
