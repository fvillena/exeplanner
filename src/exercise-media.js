export const animationUrlPattern = /^\/exercise-media\/videos\/[A-Za-z0-9_-]+\.gif$(?![\s\S])/;
export const imageUrlPattern = /^\/exercise-media\/images\/[A-Za-z0-9_-]+\.(png|jpg|jpeg|webp)$(?![\s\S])/;

export const isValidAnimationUrl = (value) => typeof value === "string" && value.length <= 512 && animationUrlPattern.test(value);
export const isValidImageUrl = (value) => typeof value === "string" && value.length <= 512 && imageUrlPattern.test(value);

export function isValidExerciseMedia(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every((key) =>
    key === "animationUrl" ? isValidAnimationUrl(value[key])
      : key === "imageUrl" && isValidImageUrl(value[key]));
}
