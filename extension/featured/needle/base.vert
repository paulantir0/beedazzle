#version 300 es
precision highp float;
layout(location=0) in vec4 point;
layout(location=1) in vec4 direction;
layout(location=2) in vec2 coord;
layout(location=3) in vec4 baked;
uniform int dynamicPart;
uniform vec3 eye,rightV,axisV,upV;
uniform mat4 pose;
uniform vec2 lens;
uniform float mirror;
out vec3 position;
out vec3 normal;
out vec4 luminous;
out vec2 uv;
flat out int material;
void main(){
    material=int(point.w+.1);
    if(dynamicPart==0){
        position=point.xyz/vec3(5920,3010,10030)-vec3(5.45,6.8,.42);
        if(material==65||material==62)position.z+=.000246;
        normal=direction.xyz;
        uv=coord;
        if(material==2||material==4||material==5||material==7)uv*=32.;
        luminous=vec4(6.*baked.rgb*baked.rgb,baked.w);
    }else{
        if(dynamicPart>1)material=dynamicPart;
        position=(pose*vec4(point.xyz,1.)).xyz;
        normal=mat3(pose)*direction.xyz;
        uv=coord;
        luminous=vec4(.92,.72,.55,.98);
    }
    vec3 rel=vec3(position.xy,position.z*mirror)-eye;
    float z=dot(rel,axisV);
    gl_Position=vec4(dot(rightV,rel)/lens.x,dot(upV,rel)/lens.y,z*1.00068595-.02400823,z);
}
