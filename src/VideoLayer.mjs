import {
  ArcType, CallbackProperty, Color, ColorMaterialProperty, ConstantProperty, BoundingSphere, Buffer, BufferUsage, Cartesian3, Cartesian4, Cartographic, ComponentDatatype,
  DrawCommand, Ellipsoid, EllipsoidTerrainProvider, EllipsoidalOccluder, IndexDatatype, Matrix4, Pass, RenderState,
  BlendingState, ShaderProgram, Texture, VertexArray, destroyObject
} from "cesium";
import {cells, ellipsoidCells, videoIndices, videoMesh, projectedSize, videoProjection, VideoDemand} from "./videoGeometry.mjs";

// Keep the version-specific Cesium render commands isolated here. Geometry,
// imagery and camera motion can change independently.
const vertexShaderSource=`
  in vec3 position;
  in vec3 imageCoord;
  out vec3 uvq;
  void main() {
    uvq = imageCoord;
    gl_Position = czm_modelViewProjection * vec4(position, 1.);
    czm_vertexLogDepth();
  }`;
const fragmentShaderSource=`
  uniform sampler2D frameTexture;
  uniform float opacity;
  uniform float edgeFeather;
  in vec3 uvq;
  void main() {
    vec2 uv = uvq.xy / uvq.z;
    float alpha = opacity;
    if (edgeFeather > 0.0) {
      vec2 distanceToEdge = min(uv, 1.0 - uv);
      alpha *= smoothstep(0.0, edgeFeather, min(distanceToEdge.x, distanceToEdge.y));
    }
    out_FragColor = vec4(texture(frameTexture, uv).rgb, alpha);
    czm_writeLogDepth();
  }`;

function same(a,b) {
  return a?.length===4 && b?.length===4 && a.every((p,i)=>p?.longitude===b[i]?.longitude && p?.latitude===b[i]?.latitude);
}

export class VideoLayer {
  vertices=new Float32Array((cells+1)**2*6);
  demand=new VideoDemand();
  aspect=16/9;
  enabled=false;
  opacity=1;
  edgeFeather=0;
  dirty=true;
  nextCheck=0;
  projection=null;
  corners=null;
  texture=null;
  /** @type {ReturnType<typeof videoMesh> | null} */
  surface=null;

  constructor(viewer,id,options) {
    this.viewer=viewer;
    this.id=id;
    this.options=options;
    this.removeListener=viewer.scene.postRender.addEventListener(()=>this.measure());
  }

  report(status) {
    if(this.status===status) return;
    this.status=status;
    this.options.onVideoStatus?.({platformId:this.id,status});
  }

  get active(){return this.enabled && this.opacity>0 && !!this.texture && !!this.projection;}

  configure(enabled,opacity,corners,edgeFeather=this.edgeFeather) {
    if(this.edgeFeather!==edgeFeather) {
      this.edgeFeather=edgeFeather;
      this.viewer.scene.requestRender();
    }
    if(this.enabled!==enabled || this.opacity!==opacity || !same(corners,this.expected)) {
      this.expected=corners;
      this.enabled=enabled;
      this.opacity=opacity;
      this.dirty=true;
      if(!enabled || !opacity) this.measure(true);
      this.viewer.scene.requestRender();
    }
  }

  measure(immediate=false) {
    const scene=this.viewer.scene,camera=scene.camera;
    const width=scene.drawingBufferWidth,height=scene.drawingBufferHeight;
    const now=performance.now();
    if(this.globeShown!==scene.globe.show){this.globeShown=scene.globe.show;this.dirty=true;}
    if(!immediate && now<this.nextCheck) {
      if(!this.timer) this.timer=setTimeout(()=>{this.timer=undefined;this.measure();},this.nextCheck-now+1);
      return;
    }
    const view=Matrix4.multiply(camera.frustum.projectionMatrix,camera.viewMatrix,new Matrix4());
    if(!this.dirty && this.demand.since===null && width===this.width && height===this.height && Matrix4.equals(view,this.view)) return;
    this.view=view;this.width=width;this.height=height;this.dirty=false;
    this.nextCheck=now+250;
    let size=null;
    const corners=this.expected;
    if(this.enabled && this.opacity>0 && scene.globe.show && videoProjection(corners)) {
      const points=corners.map(c=>{
        const p=Cartographic.fromDegrees(c.longitude,c.latitude);
        p.height=this.viewer.terrainProvider instanceof EllipsoidTerrainProvider?0:scene.globe.getHeight(p)??0;
        return Cartographic.toCartesian(p);
      });
      const occluder=new EllipsoidalOccluder(Ellipsoid.WGS84,camera.positionWC);
      if(points.some(p=>occluder.isPointVisible(p)) || Cartesian3.magnitude(camera.positionWC)<Ellipsoid.WGS84.minimumRadius) {
        size=projectedSize(points.map(p=>Matrix4.multiplyByVector(view,new Cartesian4(p.x,p.y,p.z,1),new Cartesian4())),width,height);
      }
    }
    const change=this.demand.update(size,this.aspect,now);
    if(change) this.options.onVideoDemand?.({platformId:this.id,...change});
    if(this.demand.since!==null && !this.timer)
      this.timer=setTimeout(()=>{this.timer=undefined;this.measure();},Math.max(1,751+this.demand.since-now));
  }

  setFrame(frame) {
    if(!this.enabled || !this.opacity) return false;
    const source=frame.image;
    const width=source.videoWidth||source.width,height=source.videoHeight||source.height;
    if(!width||!height) return false;
    if(!same(this.corners,frame.corners)) {
      const projection=videoProjection(frame.corners);
      if(!projection){this.clear();this.report("invalid");return false;}
      this.corners=frame.corners.map(c=>({...c}));
      this.projection=projection;
      this.refreshSurface();
    }
    const aspect=frame.aspectRatio||width/height;
    if(Math.abs(aspect-this.aspect)>0.001) {
      this.aspect=aspect; this.dirty=true;
    }
    // Top-left is (0,0) for every source, including unflipped ImageBitmap.
    if(this.texture?.width!==width || this.texture.height!==height) {
      this.texture?.destroy();
      this.texture=null;
      this.texture=new Texture({context:this.viewer.scene.context,source,flipY:false});
    } else this.texture.copyFrom({source});
    this.report("playing");
    this.viewer.scene.requestRender();
    return true;
  }

  outline(style) {
    if(!this.edge && this.active) {
      this.edge=this.viewer.entities.add({id:this.id+":graphic:video-edge",polyline:{
        positions:new CallbackProperty(()=>this.surface?.edge??[],false),
        arcType:ArcType.NONE,clampToGround:false
      }});
    }
    if(this.edge) {
      this.edge.show=this.active;
      this.edge.polyline.width=new ConstantProperty(style.width??2);
      this.edge.polyline.material=new ColorMaterialProperty(Color.fromCssColorString(style.color??"#65c9ff").withAlpha(style.opacity??1));
    }
  }

  refreshSurface() {
    this.dirty=true;
    if(!this.projection) return;
    const flat=this.viewer.terrainProvider instanceof EllipsoidTerrainProvider;
    const grid=flat?ellipsoidCells(this.projection):cells;
    const height=flat?()=>0:p=>this.viewer.scene.globe.getHeight(p);
    this.surface=videoMesh(this.projection,height,this.vertices,grid);
    this.geometryDirty=true;
  }

  releaseCommand() {
    this.command?.vertexArray.destroy();
    this.command?.shaderProgram.destroy();
    this.command=undefined;
  }

  createCommand(context,opaque) {
    this.grid=this.surface.cells;
    this.opaque=opaque;
    this.buffer=Buffer.createVertexBuffer({context,typedArray:this.vertices,usage:BufferUsage.DYNAMIC_DRAW});
    const vertexArray=new VertexArray({context,attributes:[0,1].map(index=>({
      index,vertexBuffer:this.buffer,componentsPerAttribute:3,componentDatatype:ComponentDatatype.FLOAT,
      strideInBytes:24,offsetInBytes:index*12
    })),indexBuffer:Buffer.createIndexBuffer({context,typedArray:videoIndices(this.grid),usage:BufferUsage.STATIC_DRAW,indexDatatype:IndexDatatype.UNSIGNED_SHORT})});
    this.command=new DrawCommand({
      owner:this,vertexArray,pass:opaque?Pass.OPAQUE:Pass.TRANSLUCENT,
      shaderProgram:ShaderProgram.fromCache({context,vertexShaderSource,fragmentShaderSource,attributeLocations:{position:0,imageCoord:1}}),
      renderState:RenderState.fromCache({depthTest:{enabled:true},depthMask:opaque,blending:opaque?BlendingState.DISABLED:BlendingState.ALPHA_BLEND}),
      uniformMap:{frameTexture:()=>this.texture,opacity:()=>this.opacity,edgeFeather:()=>this.edgeFeather}
    });
  }

  update(frameState) {
    if(!this.active || !this.viewer.scene.globe.show || !frameState.passes.render) return;
    const opaque=this.opacity===1 && this.edgeFeather===0;
    if(!this.command || this.grid!==this.surface.cells || this.opaque!==opaque) {
      this.releaseCommand();
      this.createCommand(frameState.context,opaque);
      this.geometryDirty=true;
    }
    if(this.geometryDirty) {
      this.buffer.copyFromArrayView(this.vertices);
      this.command.modelMatrix=this.surface.modelMatrix;
      this.command.boundingVolume=BoundingSphere.fromPoints(this.surface.points);
      this.geometryDirty=false;
    }
    frameState.commandList.push(this.command);
  }

  clear() {
    this.texture?.destroy();
    this.texture=this.corners=this.projection=this.surface=null;
    this.camera=this.vmtiReports=undefined;
    this.report("waiting");
    this.viewer.scene.requestRender();
  }

  isDestroyed(){return false;}
  destroy() {
    clearTimeout(this.timer);
    this.removeListener();
    if(this.demand.tier) this.options.onVideoDemand?.({platformId:this.id,visible:false,width:0,height:0});
    if(this.edge) this.viewer.entities.remove(this.edge);
    this.texture?.destroy();
    this.releaseCommand();
    return destroyObject(this);
  }
}
