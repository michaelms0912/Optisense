import type { Color } from './types'

// The optional GPU stage packs 32 pixels per output texel. It only rejects
// colors that cannot pass Outlines.detect. Shape and motion stay on the CPU.
// Integer textures avoid rgb rounding and color conversion across drivers.
export function outlineMask(width: number, height: number, color: Color) {
  if (width % 32 !== 0) return
  try {
    const gl = new OffscreenCanvas(width / 32, height).getContext('webgl2', {
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
    })
    if (!gl) return
    const program = gl.createProgram()!
    for (const [kind, source] of [
      [
        gl.VERTEX_SHADER,
        `#version 300 es
      void main() {
        gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.);
      }`,
      ],
      [
        gl.FRAGMENT_SHADER,
        `#version 300 es
      precision highp int;
      uniform highp usampler2D image;
      uniform int color;
      out uvec4 mask;
      bool candidate(ivec3 c) {
        if (color==1) return min(c.r,c.g)>=54 && min(c.r,c.g)-c.b>=16;
        if (color==2) return c.r>=90 && c.b>=130 && c.r-c.g>32 && c.b-c.g>50;
        return c.r>=90 && c.r-c.g>27 && c.r-c.b>16 && abs(c.g-c.b)<85;
      }
      void main() {
        ivec2 start=ivec2(gl_FragCoord.xy)*ivec2(32,1);
        uvec4 bits=uvec4(0u);
        for(int i=0;i<32;i++) {
          if(candidate(ivec3(texelFetch(image,start+ivec2(i,0),0).rgb))) bits[i/8] |= 1u<<uint(i%8);
        }
        mask=bits;
      }`,
      ],
    ] as const) {
      const shader = gl.createShader(kind)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
    gl.useProgram(program)
    gl.uniform1i(
      gl.getUniformLocation(program, 'color'),
      color === 'yellow' ? 1 : color === 'purple' ? 2 : 0,
    )
    const texture = (w: number) => {
      const target = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, target)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8UI, w, height)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      return target
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer())
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture(width / 32), 0)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return
    texture(width)
    const result = new Uint8Array((width * height) / 8)
    return (pixels: Uint8ClampedArray) => {
      try {
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          width,
          height,
          gl.RGBA_INTEGER,
          gl.UNSIGNED_BYTE,
          new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.length),
        )
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        gl.readPixels(0, 0, width / 32, height, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, result)
        if (gl.getError() === gl.NO_ERROR && !gl.isContextLost()) return result
      } catch {
        // The host can reclaim the GPU at any time. Use this frame on CPU.
      }
    }
  } catch {
    return
  }
}
