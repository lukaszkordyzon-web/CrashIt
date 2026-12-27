declare const __APP_VERSION__: string;
declare const __GIT_REV__: string;
declare const __BUILD_DATE__: string;
declare module '*.exr?inline' {
  const url: string;
  export default url;
}
